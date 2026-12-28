import { startCloudFixture, exerciseNativeCloud } from './native-cloud.mjs';
import { measureNativeChat } from './native-chat-performance.mjs';
import { installChatMeasurement } from './chat-performance.mjs';
// Real Tauri/WebKit window, native services and a test server; no model inference.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stage = await mkdtemp(path.join(tmpdir(), 'straggler-native-test-'));
const builtBinary =
  process.env.STRAGGLER_TEST_NATIVE ||
  path.join(desktop, 'src-tauri/target/debug/straggler-desktop');
const binary =
  process.env.STRAGGLER_TEST_NATIVE ||
  path.join(stage, 'desktop without launcher', 'straggler-desktop');
const forbiddenCommands = path.join(stage, 'unexpected-desktop-command');
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function pdfFixture() {
  const text = 'BT /F1 12 Tf 40 750 Td (Native PDF attachment text) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
  ];
  let document = '%PDF-1.4\n';
  const offsets = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(document));
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(document);
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  document += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(document);
}

const portReservations = [];
async function reservePort() {
  const socket = net.createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  portReservations.push(socket);
  return port;
}

async function releasePortReservations() {
  await Promise.all(
    portReservations.splice(0).map(
      (socket) =>
        new Promise((resolve, reject) => {
          socket.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
}

async function until(predicate, description) {
  const deadline = Date.now() + 20000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      if (await predicate()) return;
    } catch (error) {
      lastError = error;
    }
    await wait(100);
  }
  throw new Error(`Timed out: ${description}${lastError ? ` (${lastError.message})` : ''}`, {
    cause: lastError,
  });
}

let app, driver, session, inspectPage, captureScreenshot, hubFixture, cloudFixture;
let fixturePorts = {};
try {
  if (!process.env.STRAGGLER_TEST_NATIVE) {
    await mkdir(path.dirname(binary));
    await copyFile(builtBinary, binary);
    await chmod(binary, 0o755);
  }
  const guards = path.join(stage, 'guarded-tools');
  await mkdir(guards);
  const rejectCommandBody = 'printf "%s\\n" "$0 $*" >> "$STRAGGLER_FORBIDDEN_COMMANDS"\nexit 99\n';
  for (const tool of ['bash', 'curl', 'ss', 'ps', 'find', 'gfind', 'gmv', 'gtimeout', 'timeout']) {
    await writeFile(path.join(guards, tool), '#!/bin/sh\n' + rejectCommandBody, { mode: 0o755 });
  }
  const python = execFileSync('python3', ['-c', 'import sys;print(sys.executable)'], {
    encoding: 'utf8',
  }).trim();
  await writeFile(
    path.join(guards, 'python3'),
    '#!/bin/sh\nif [ "$1" != "$STRAGGLER_FIXTURE_SERVER" ]; then\n' +
      rejectCommandBody +
      'fi\nexec "$STRAGGLER_FIXTURE_PYTHON" "$@"\n',
    { mode: 0o755 },
  );
  const llama = path.join(stage, 'llama.cpp');
  const models = path.join(stage, 'models');
  await mkdir(path.join(llama, 'build/bin'), { recursive: true });
  await mkdir(models);
  await copyFile(
    path.join(desktop, 'tests/fixtures/server.py'),
    path.join(llama, 'build/bin/llama-server'),
  );
  await chmod(path.join(llama, 'build/bin/llama-server'), 0o755);
  await writeFile(path.join(models, 'test-model.gguf'), '');
  // Keep the probes bound until sibling fixtures have chosen their ports.
  const port = await reservePort(),
    automationPort = await reservePort();
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(STRAGGLER_|MIR_|SPUTNIK_|LLAMA_)/.test(key)),
  );
  hubFixture = spawn(python, [path.join(desktop, 'tests/fixtures/huggingface.py')], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let hubEndpoint = '';
  hubFixture.stdout.setEncoding('utf8');
  hubFixture.stdout.on('data', (chunk) => {
    hubEndpoint += chunk;
  });
  await until(
    () => /^http:\/\/127\.0\.0\.1:\d+\/$/.test(hubEndpoint.trim()),
    'loopback Hub fixture',
  );
  cloudFixture = await startCloudFixture();
  fixturePorts = {
    server: port,
    automation: automationPort,
    hub: Number(new URL(hubEndpoint.trim()).port),
    cloud: Number(new URL(cloudFixture.endpoint).port),
  };
  assert.equal(new Set(Object.values(fixturePorts)).size, 4, 'Fixture ports must be distinct.');
  Object.assign(environment, {
    STRAGGLER_TEST_CLOUD_ENDPOINT: cloudFixture.endpoint,
    PATH: guards + path.delimiter + process.env.PATH,
    HOME: stage,
    STRAGGLER_FORBIDDEN_COMMANDS: forbiddenCommands,
    STRAGGLER_FIXTURE_PYTHON: python,
    STRAGGLER_FIXTURE_SERVER: path.join(llama, 'build/bin/llama-server'),
    XDG_CONFIG_HOME: path.join(stage, 'config'),
    XDG_DATA_HOME: path.join(stage, 'data'),
    STRAGGLER_LLAMA_CPP_DIR: llama,
    STRAGGLER_MODELS_DIR: models,
    STRAGGLER_PORT: String(port),
    TEST_REQUEST: path.join(stage, 'request.json'),
    TEST_LAUNCH: path.join(stage, 'launch.json'),
    STRAGGLER_TEST_HF_ENDPOINT: hubEndpoint.trim(),
    TAURI_WEBDRIVER_PORT: String(automationPort),
  });
  if (process.env.STRAGGLER_CAPTURE_DOCS)
    Object.assign(environment, {
      STRAGGLER_LLAMA_CPP_DIR: '',
      STRAGGLER_MODELS_DIR: '',
      STRAGGLER_PORT: '9931',
    });
  const log = createWriteStream(path.join(stage, 'app.log'));
  await releasePortReservations();
  app = spawn(binary, [], { cwd: tmpdir(), env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
  app.stdout.pipe(log);
  app.stderr.pipe(log);
  driver = `http://127.0.0.1:${automationPort}`;
  async function request(method, endpoint, data, timeout = 5000) {
    const response = await fetch(driver + endpoint, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(timeout),
    });
    const { value } = await response.json();
    if (!response.ok || value?.error)
      throw new Error(value?.message || `WebDriver ${response.status}`);
    return value;
  }
  await until(async () => {
    if (app.exitCode !== null || app.signalCode !== null) {
      throw new Error(`Desktop exited before WebDriver startup: ${app.exitCode ?? app.signalCode}`);
    }
    const status = await request('GET', '/status');
    return status.ready;
  }, 'native WebDriver server');
  // Session creation can wait 10s for the window and 30s for WebKit evaluation.
  // Send it once with that budget instead of aborting and retrying every 5s.
  const created = await request('POST', '/session', { capabilities: {} }, 45000);
  session = created.sessionId;
  assert.ok(session, 'WebDriver must return a session identifier');
  async function evaluate(expression) {
    return request('POST', `/session/${session}/execute/sync`, {
      script: `return (${expression})`,
      args: [],
    });
  }
  async function reloadPage() {
    const previousOrigin = await evaluate('performance.timeOrigin');
    await evaluate('location.reload()');
    // Reload can return while the old document still contains the target controls.
    await until(async () => {
      const currentOrigin = await evaluate('performance.timeOrigin');
      return typeof currentOrigin === 'number' && currentOrigin !== previousOrigin;
    }, 'new native document after reload');
  }
  async function screenshot() {
    return request('GET', `/session/${session}/screenshot`);
  }
  inspectPage = evaluate;
  captureScreenshot = screenshot;
  async function fillField(selector, text) {
    await evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      if (input.isContentEditable) {
        input.focus();
        const range = document.createRange();
        range.selectNodeContents(input);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', ${JSON.stringify(text)});
        input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
        return;
      }
      if (!(input instanceof HTMLInputElement) && !(input instanceof HTMLTextAreaElement)) {
        throw new Error('Field is not an editable text control: ' + ${JSON.stringify(selector)});
      }
      const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, ${JSON.stringify(text)});
      input.dispatchEvent(new Event('input', {bubbles:true}));
    })()`);
  }
  async function sendMessage(text) {
    // Native fixture restarts can finish before the UI's next server-status poll.
    await until(
      () =>
        evaluate(
          'document.querySelector(".local-badge")?.textContent === "Ready" && document.querySelector(".rich-composer-field")?.isContentEditable',
        ),
      'ready server and editable composer',
    );
    await fillField('.rich-composer-field', text);
    await until(
      () => evaluate('!document.querySelector(".send-button").disabled'),
      'enabled composer',
    );
    await evaluate('document.querySelector(".composer").requestSubmit()');
  }
  if (process.env.STRAGGLER_CAPTURE_DOCS) {
    const captureVersion = process.env.STRAGGLER_CAPTURE_DOCS;
    assert.match(captureVersion, /^[a-z0-9-]+$/, 'Use a new screenshot version directory');
    const captureDirectory = path.join(desktop, 'test-results/docs', captureVersion);
    await mkdir(path.dirname(captureDirectory), { recursive: true });
    await mkdir(captureDirectory);
    await until(
      () => evaluate('document.querySelector(".settings-heading h1")?.textContent === "Settings"'),
      'first-launch setup',
    );
    await evaluate('document.querySelector(".settings-heading button").click()');
    const capture = async (name) => {
      await wait(250);
      const shot = await screenshot();
      await writeFile(path.join(captureDirectory, name), Buffer.from(shot, 'base64'), {
        flag: 'wx',
      });
    };
    await capture('desktop-chat.png');
    await evaluate(
      'Array.from(document.querySelectorAll(".sidebar-bottom button")).find(button => button.textContent.trim() === "Settings").click()',
    );
    await until(() => evaluate('!!document.querySelector(".settings-nav")'), 'settings page');
    await evaluate(
      'Array.from(document.querySelectorAll(".settings-nav button")).find(button => button.textContent === "Model library").click()',
    );
    await until(
      () =>
        evaluate('document.querySelector(".settings-content h2")?.textContent === "Model library"'),
      'model settings',
    );
    await capture('desktop-settings.png');
    // Destroying the window also closes the automation response channel.
    await evaluate('window.__TAURI_INTERNALS__.invoke("plugin:window|destroy")').catch(() => {});
    await until(() => app.exitCode !== null, 'capture window exit');
    console.log(
      'Captured real first-launch desktop and settings screens without models or inference.',
    );
  } else {
    await until(
      () =>
        evaluate(
          'document.querySelector(".model-switch")?.textContent.includes("test-model.gguf") && !document.querySelector(".header-controls .primary-button").disabled',
        ),
      'native configuration',
    );
    const invokeNative = (command, args) =>
      evaluate(
        `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`,
      );
    // Exercise the real registry-to-Rust payload and temporary chat owner across IPC.
    const original = await invokeNative('configuration', {});
    await evaluate('document.querySelector(".setup-picker button").click()');
    await until(
      () => evaluate(`!!document.querySelector('[data-value=":save"]')`),
      'configuration menu',
    );
    await evaluate(`document.querySelector('[data-value=":save"]').click()`);
    await until(
      () => evaluate('!!document.querySelector(".confirmation input:not([readonly])")'),
      'configuration editor',
    );
    await fillField('.confirmation input', 'Native setup');
    await evaluate('document.querySelector(".confirmation .primary-button").click()');
    await until(
      () => evaluate('document.querySelector(".model-name")?.textContent === "Native setup"'),
      'save native configuration',
    );
    const edited = await invokeNative('save_chat_defaults', {
      temporaryFor: 'Native setup',
      values: { chat_system_prompt: 'Session instructions' },
    });
    assert.equal(edited.settings.chat_system_prompt, 'Session instructions');
    assert.equal(edited.defaultChat.chat_system_prompt, original.settings.chat_system_prompt);
    await evaluate('document.querySelector(".setup-picker button").click()');
    await until(
      () => evaluate(`!!document.querySelector('[data-value=""]')`),
      'leave configuration option',
    );
    await evaluate(`document.querySelector('[data-value=""]').click()`);
    await until(
      () => evaluate('document.querySelector(".model-name")?.textContent === "test-model.gguf"'),
      'leave native configuration',
    );
    assert.deepEqual((await invokeNative('configuration', {})).settings, original.settings);
    await evaluate('document.querySelector(".setup-notice button").click()');
    await evaluate(
      'Array.from(document.querySelectorAll(".sidebar-bottom button")).find(button => button.textContent.trim() === "Settings").click()',
    );
    await until(() => evaluate('!!document.querySelector(".settings-nav")'), 'settings navigation');
    await evaluate(
      'Array.from(document.querySelectorAll(".settings-nav button")).find(button => button.textContent.trim() === "llama.cpp and hardware").click()',
    );
    await until(
      () => evaluate('!!document.querySelector("input[aria-label^=CPU]")'),
      'performance fields',
    );
    await fillField('input[aria-label="CPU threads"]', '0');
    await until(
      () =>
        evaluate(
          'document.querySelector("input[aria-label^=CPU]")?.getAttribute("aria-invalid") === "true"',
        ),
      'native validation attached to its field',
    );
    assert.match(
      await evaluate('document.querySelector(".field-error").textContent'),
      /positive integer/,
    );
    await fillField('input[aria-label="CPU threads"]', '2');
    await until(
      async () =>
        (await invokeNative('configuration', {})).settings.threads === '2' &&
        (await evaluate(
          'document.querySelector("input[aria-label^=CPU]")?.getAttribute("aria-invalid") !== "true"',
        )),
      'corrected settings',
    );
    await evaluate('document.querySelector(".settings-heading button").click()');
    // Check the real Tauri command envelope before a model is available.
    const botId = await invokeNative('bot_action', {
      action: {
        action: 'save',
        draft: {
          name: 'Native test bot',
          task: 'Summarize each file.',
          kind: 'custom',
          source: null,
          schedule: { mode: 'manual' },
          notes: false,
        },
      },
    });
    const library = await invokeNative('bot_action', { action: { action: 'list' } });
    assert.equal(library.bots.find((bot) => bot.id === botId)?.source, null);
    await invokeNative('bot_action', { action: { action: 'delete', id: botId } });
    await evaluate('document.querySelector(".model-picker-trigger").click()');
    await until(
      () => evaluate('!!document.querySelector(".panel .primary-button:not(:disabled)")'),
      'model selection',
    );
    await evaluate('document.querySelector(".panel .primary-button").click()');
    await until(
      () => evaluate('document.querySelector(".local-badge")?.textContent === "Ready"'),
      'server readiness',
    );
    await until(
      () =>
        evaluate(
          'document.querySelector(".reasoning-menu .composer-chip")?.title === "Reasoning: On · Default"',
        ),
      'reasoning state from the active native server',
    );
    await mkdir(path.join(desktop, 'test-results'), { recursive: true });
    await writeFile(
      path.join(desktop, 'test-results/native-ready.png'),
      Buffer.from(await screenshot(), 'base64'),
    );
    // Production WebView fonts and CSP cannot be established by browser preview alone.
    // Reuse the first fixture response rather than add another native inference turn.
    await evaluate(`(() => {
      window.mathCspViolations = [];
      document.addEventListener('securitypolicyviolation', event => window.mathCspViolations.push(event.violatedDirective));
    })()`);
    await sendMessage('Native test question');
    await until(
      () => evaluate(`!!document.querySelector('[aria-label="Copy response"]')`),
      'native streaming response',
    );
    assert.match(
      await evaluate('document.querySelector(".assistant .markdown").textContent'),
      /caffè ☕/,
    );
    const history = path.join(stage, 'data/straggler/desktop/conversations');
    let conversationFile, saved;
    // Rendering a response and atomically saving it are separate async operations.
    await until(async () => {
      const files = await readdir(history);
      const filename = files.find((name) => name.endsWith('.json'));
      if (!filename) return false;
      conversationFile = path.join(history, filename);
      saved = JSON.parse(await readFile(conversationFile, 'utf8'));
      return saved.messages[1]?.status === 'complete';
    }, 'completed response persisted');
    assert.equal(
      saved.messages[1].content,
      'caffè ☕\n\nInline \\(x^2\\).\n\n$$\n\\frac{a}{b}\n$$\n\n```python\nprint(1)\n```',
    );
    await until(
      () =>
        evaluate(
          'document.querySelectorAll(".assistant .katex-mathml math").length === 2 && Array.from(document.fonts).some(face => face.family === "KaTeX_Main" && face.status === "loaded")',
        ),
      'native math and locally loaded KaTeX fonts',
    );
    assert.deepEqual(await evaluate('window.mathCspViolations'), []);
    assert.equal(
      await evaluate('document.querySelector(".code-header").textContent.trim()'),
      'python',
    );
    assert.equal(saved.messages[1].status, 'complete');
    const shot = await screenshot();
    await writeFile(
      path.join(desktop, 'test-results/native-chat.png'),
      Buffer.from(shot, 'base64'),
    );
    // Exercise file commands against real IPC and temporary documents, then use
    // the native window to reopen and remove the stored attachment conversation.
    const attachmentChatId = crypto.randomUUID();
    const attachmentChat = {
      id: attachmentChatId,
      title: 'Attachment contract',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      model: null,
      messages: [],
      options: { systemPrompt: 'Native chat own prompt', reasoning: null, effort: null },
    };
    await exerciseNativeCloud({
      evaluate,
      until,
      fillField,
      invokeNative,
      screenshot,
      output: path.join(desktop, 'test-results/native-cloud.png'),
      fixture: cloudFixture,
    });
    // Exercise the real window and IPC with a memory keychain and injected search provider.
    const initialSearch = await invokeNative('web_search_status', { refresh: false });
    assert.equal(initialSearch.saved, false);
    assert.equal(initialSearch.selected, 'direct');
    assert.equal(initialSearch.available, false);
    assert.deepEqual(
      initialSearch.directEngines.map((engine) => engine.id),
      ['keenable', 'parallel'],
    );
    await evaluate(
      'document.querySelector(".sidebar-bottom [data-control-id=button-settings]").click()',
    );
    await evaluate(
      'Array.from(document.querySelectorAll(".settings-nav button")).find(button => button.textContent === "Web search").click()',
    );
    await until(
      () => evaluate(`!!document.querySelector('input[aria-label="Tavily API key"]')`),
      'web search settings',
    );
    await evaluate('document.querySelector("#web-search-engine-keenable").click()');
    await until(async () => {
      const preferences = await invokeNative('preferences_read');
      return JSON.stringify(preferences.directSearchEngines) === '["keenable"]';
    }, 'saved Keenable opt-in');
    assert.equal((await invokeNative('web_search_status', { refresh: false })).available, true);
    await fillField('input[aria-label="Tavily API key"]', 'native-search-secret');
    await evaluate(
      'Array.from(document.querySelectorAll(".settings-section button")).find(button => button.textContent === "Save and verify").click()',
    );
    await until(
      () =>
        evaluate(
          'document.querySelector(".success-message")?.textContent === "Key verified and saved in the system keychain."',
        ),
      'mock key verification',
    );
    await evaluate('document.querySelector(".settings-heading button").click()');
    assert.equal(
      await evaluate(
        'document.querySelector(".web-search-menu button").getAttribute("aria-pressed")',
      ),
      'false',
    );
    await evaluate('document.querySelector(".new-chat").click()');
    await evaluate('document.querySelector(".web-search-menu button").click()');
    await until(
      () => evaluate('!!document.querySelector(".web-search-menu [role=dialog]")'),
      'first web search notice',
    );
    await evaluate(
      'Array.from(document.querySelectorAll(".web-search-menu button")).find(button => button.textContent === "Got it").click()',
    );
    // The notice saves consent asynchronously before enabling persistent search.
    await until(
      () =>
        evaluate(
          'document.querySelector(".web-search-menu button")?.getAttribute("aria-pressed") === "true"',
        ),
      'web search enabled after consent',
    );
    await sendMessage('Native web question');
    await until(
      () =>
        evaluate(
          '!!document.querySelector(".message-sources") && !document.querySelector(".send-button.stop")',
        ),
      'native web response sources',
    );
    assert.equal(
      await evaluate(
        'document.querySelector(".web-search-menu button").getAttribute("aria-pressed")',
      ),
      'true',
    );
    assert.equal((await invokeNative('preferences_read')).webSearchEnabled, true);
    await evaluate('document.querySelector(".web-search-menu button").click()');
    await until(
      async () => (await invokeNative('preferences_read')).webSearchEnabled === false,
      'persistent web search turned off',
    );
    assert.match(
      await evaluate('document.querySelector(".message-sources").textContent'),
      /Simulated source/,
    );
    const webConversation = (await invokeNative('history_list', {})).find(
      (chat) => chat.title === 'Native web question',
    );
    assert.equal(webConversation.messages[1].sources[0].n, 1);
    assert.equal(webConversation.messages[1].webSearch.fallback, true);
    assert.equal(webConversation.messages[1].webSearch.provider, 'direct');
    assert.deepEqual(webConversation.messages[1].webSearch.readSources, [1]);
    assert.ok(!JSON.stringify(webConversation).includes('native-search-secret'));
    await writeFile(
      path.join(desktop, 'test-results/native-web-search.png'),
      Buffer.from(await screenshot(), 'base64'),
    );
    await evaluate(
      'document.querySelector(".sidebar-bottom [data-control-id=button-settings]").click()',
    );
    await evaluate(
      'Array.from(document.querySelectorAll(".settings-nav button")).find(button => button.textContent === "Web search").click()',
    );
    await until(
      () =>
        evaluate(
          '!!Array.from(document.querySelectorAll(".settings-section button")).find(button => button.textContent === "Remove key" && !button.disabled)',
        ),
      'remove mock key control',
    );
    await evaluate(
      'Array.from(document.querySelectorAll(".settings-section button")).find(button => button.textContent === "Remove key").click()',
    );
    await until(
      async () => !(await invokeNative('web_search_status', { refresh: false })).saved,
      'mock key removed',
    );
    await evaluate('document.querySelector(".settings-heading button").click()');
    await evaluate(
      `document.querySelector('[aria-label="Options for Native web question"]').click()`,
    );
    await evaluate(
      `document.querySelector('[role="menuitem"][aria-label="Delete Native web question"]').click()`,
    );
    await until(
      () => evaluate('!!document.querySelector(".confirmation .danger-button")'),
      'delete web fixture chat',
    );
    await evaluate('document.querySelector(".confirmation .danger-button").click()');
    await until(
      () => evaluate('!document.querySelector(".confirmation")'),
      'web fixture chat removed',
    );
    await evaluate(`document.querySelector('[title="Native test question"]').click()`);
    const folderInfo = await invokeNative('models_folder_info', {});
    assert.ok(
      folderInfo.defaultPath.startsWith(stage + path.sep),
      'Tauri app data must use the isolated test user',
    );
    const credential = await invokeNative('hf_token_save', { token: 'hf_native_fixture' });
    assert.deepEqual(Object.keys(credential).sort(), ['available', 'error', 'saved']);
    assert.equal(credential.saved, true);
    await evaluate('document.querySelector(".model-picker-trigger").click()');
    await evaluate(
      'Array.from(document.querySelectorAll(".model-group-actions button")).find(button => button.textContent === "Download models…").click()',
    );
    await fillField('[aria-label="Search Hugging Face"]', 'publisher/repository');
    await evaluate('document.querySelector(".hf-search").requestSubmit()');
    await until(
      () =>
        evaluate(`(() => {
          const selected = document.querySelector('.hf-variants input:checked');
          const download = Array.from(document.querySelectorAll('.hf-browser button'))
            .find(button => button.textContent === 'Download selected files');
          return !!selected && !!download && !download.disabled;
        })()`),
      'selected native Hub variant and enabled download',
    );
    await evaluate(
      'Array.from(document.querySelectorAll(".hf-browser button")).find(button => button.textContent === "Download selected files").click()',
    );
    await until(
      () =>
        evaluate(
          'document.querySelector(".hf-download")?.textContent.includes("SHA-256 verified")',
        ),
      'native checksum-verified Hub download',
    );
    const downloaded = (await invokeNative('hf_downloads', {}))[0];
    const downloadedPath = path.join(
      downloaded.root,
      downloaded.plan.repository,
      path.basename(downloaded.plan.files[0].path),
    );
    assert.equal(
      createHash('sha256')
        .update(await readFile(downloadedPath))
        .digest('hex'),
      downloaded.plan.files[0].sha256,
    );
    const ledger = await readFile(
      path.join(path.dirname(history), 'huggingface/downloads.json'),
      'utf8',
    );
    assert.equal(ledger.includes('hf_native_fixture'), false);
    await writeFile(
      path.join(desktop, 'test-results/native-hugging-face.png'),
      Buffer.from(await screenshot(), 'base64'),
    );
    await invokeNative('hf_token_save', { token: null });
    await evaluate('document.querySelector(".panel-heading button").click()');
    await invokeNative('history_create', { conversation: attachmentChat });
    for (const [extension, original, text] of [
      ['txt', Buffer.from('Native attachment text ☕'), 'Native attachment text ☕'],
      ['pdf', pdfFixture(), 'Native PDF attachment text'],
    ]) {
      const source = path.join(stage, `attachment.${extension}`);
      await writeFile(source, original);
      const attached = await invokeNative('attachment_add', { id: attachmentChatId, path: source });
      const attachment = attached.attachments.at(-1);
      assert.equal(attachment.extension, extension);
      assert.ok(attachment.text.includes(text));
      await rm(source);
      const downloaded = path.join(stage, `download.${extension}`);
      await invokeNative('attachment_download', {
        id: attachmentChatId,
        attachmentId: attachment.id,
        destination: downloaded,
      });
      assert.deepEqual(await readFile(downloaded), original);
    }
    const attachmentFiles = (await readdir(path.join(history, attachmentChatId))).sort();
    const retrieved = await invokeNative('attachment_search', {
      id: attachmentChatId,
      temporary: false,
      query: 'Native attachment',
      budget: 512,
    });
    assert.equal(retrieved.length, 2);
    const selected = await invokeNative('attachment_search', {
      id: attachmentChatId,
      temporary: false,
      query: 'Native attachment',
      budget: 128,
      selection: { fileIds: [retrieved[1].fileId], mode: 'lookup' },
    });
    assert.deepEqual(
      selected.map((source) => source.fileId),
      [retrieved[1].fileId],
    );
    assert.ok(
      retrieved.every(
        (source) => source.conversationId === attachmentChatId && source.projectId === undefined,
      ),
    );
    assert.deepEqual((await readdir(path.join(history, attachmentChatId))).sort(), attachmentFiles);
    // Exercise the new command and the grouped reply over Tauri with real IDs.
    const items = (await invokeNative('history_list', {}))
      .filter(({ id }) => id === attachmentChatId || id === saved.id)
      .map(({ id, updatedAt }) => ({ id, updatedAt }));
    assert.equal(items.length, 2);
    const starred = await invokeNative('project_batch', {
      request: { items, action: { kind: 'starChats', starred: true } },
    });
    assert.equal(starred.conversations.length, 2);
    assert.ok(starred.conversations.every((chat) => chat.starred));
    const undone = await invokeNative('project_undo', { token: starred.undoToken });
    assert.equal(undone.conversations.length, 2);
    assert.ok(undone.conversations.every((chat) => !chat.starred));
    const exported = path.join(stage, 'export.json');
    await invokeNative('write_export', {
      path: exported,
      contents: JSON.stringify([{ role: 'user', content: 'Imported text' }]),
    });
    const imported = await invokeNative('read_conversation_import', { path: exported });
    assert.equal(imported.messages[0].content, 'Imported text');
    const group = await invokeNative('read_conversation_imports', { paths: [exported, exported] });
    assert.deepEqual(group, [imported, imported]);
    const copies = await invokeNative('history_import_many', {
      chats: [attachmentChat, attachmentChat],
    });
    assert.equal(new Set([attachmentChatId, ...copies.map((chat) => chat.id)]).size, 3);
    const duplicate = await invokeNative('history_duplicate', { id: attachmentChatId });
    assert.equal(duplicate.attachments.length, 2);
    for (const chat of [...copies, duplicate])
      await invokeNative('history_delete', { id: chat.id });
    await reloadPage();
    await until(
      () => evaluate(`!!document.querySelector('[title="Attachment contract"]')`),
      'native attachment history',
    );
    await evaluate(`document.querySelector('[title="Attachment contract"]').click()`);
    await until(
      () => evaluate('document.querySelector("#open-details .file-count")?.textContent === "2"'),
      'attachment count in chat header',
    );
    await evaluate('document.querySelector("#open-details").click()');
    await until(
      () =>
        evaluate(
          'document.querySelector("#chat-details:not([hidden]) .file-name")?.textContent === "attachment.txt"',
        ),
      'native chat attachments',
    );
    await until(
      () =>
        evaluate(
          'document.querySelector(".type-pdf .file-name")?.textContent === "attachment.pdf"',
        ),
      'native PDF attachment',
    );
    // Verify project/file persistence and membership through real IPC and one
    // window round trip. Archive, editing and deletion variations belong to the
    // focused Rust and browser project suites.
    async function clickControl(controlId) {
      const selector = JSON.stringify(`[data-control-id="${controlId}"]`);
      await until(
        () =>
          evaluate(`(() => {
            const control = document.querySelector(${selector});
            return !!control && !control.disabled && control.getAttribute('aria-disabled') !== 'true';
          })()`),
        `native control ${controlId}`,
      );
      await evaluate(`document.querySelector(${selector}).click()`);
    }
    const projectId = crypto.randomUUID();
    const projectName = 'Native project';
    const projectInstructions = 'Use these native project instructions for every member chat.';
    const projectSourceText = 'Project source text stays on the device. ☕';
    const projectSource = path.join(stage, 'source.txt');
    await writeFile(projectSource, projectSourceText);
    const createdProject = await invokeNative('project_save', {
      project: {
        id: projectId,
        name: projectName,
        description: 'Native persistence and window contract',
        instructions: projectInstructions,
        starred: true,
        archived: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        files: [],
      },
    });
    assert.equal(createdProject.project.id, projectId);
    const addedProjectFile = await invokeNative('project_file_add', {
      projectId,
      path: projectSource,
      charactersPerToken: 4,
    });
    const projectFile = addedProjectFile.project.files[0];
    assert.equal(projectFile.text, projectSourceText);
    assert.equal(projectFile.included, true);
    const projectsRoot = path.join(stage, 'data/straggler/desktop/projects');
    const projectRecordPath = path.join(projectsRoot, projectId, 'project.json');
    const projectTextPath = path.join(projectsRoot, projectId, 'files', `${projectFile.id}.txt`);
    const projectRecord = JSON.parse(await readFile(projectRecordPath, 'utf8'));
    assert.equal(projectRecord.files[0].id, projectFile.id);
    assert.equal(Object.hasOwn(projectRecord.files[0], 'text'), false);
    assert.equal(await readFile(projectTextPath, 'utf8'), projectSourceText);
    await reloadPage();
    await until(
      () =>
        evaluate(`!!document.querySelector('[data-control-id="button-project-native-project"]')`),
      'project sidebar loaded from native storage',
    );
    await evaluate(`document.querySelector('[title="Attachment contract"]').click()`);
    await clickControl('button-options-for-attachment-contract');
    await clickControl('button-move-to-project');
    await clickControl('option-project-native-project');
    assert.match(
      await evaluate('document.querySelector(".confirmation").textContent'),
      /alongside\s+this chat’s custom prompt/,
    );
    await clickControl('button-confirm-move');
    const attachmentRecordPath = path.join(history, `${attachmentChatId}.json`);
    await until(async () => {
      const member = JSON.parse(await readFile(attachmentRecordPath, 'utf8'));
      return member.projectId === projectId && member.ownSystemPrompt === 'Native chat own prompt';
    }, 'native move preserves the own prompt');
    await until(
      () => evaluate('!!document.querySelector(\'[data-control-id="button-crumb-project"]\')'),
      'project chat opened after move',
    );
    await clickControl('button-system-prompt');
    assert.equal(
      await evaluate('document.querySelector(\'[aria-label="Effective system prompt"]\').value'),
      projectInstructions + '\n\nNative chat own prompt',
    );
    await evaluate('document.querySelector(\'[aria-label="Close system prompt"]\').click()');
    await clickControl('button-all-projects');
    await clickControl('button-open-project-native-project');
    await until(
      () =>
        evaluate(
          'document.querySelector(".project-instructions-preview")?.textContent === ' +
            JSON.stringify(projectInstructions),
        ),
      'persisted project instructions',
    );
    assert.equal(
      await evaluate(
        `document.querySelector('[aria-label="Project files"] .file-name')?.textContent`,
      ),
      'source.txt',
    );
    await writeFile(
      path.join(desktop, 'test-results/native-project.png'),
      Buffer.from(await screenshot(), 'base64'),
    );
    const cloned = await invokeNative('project_duplicate', { id: projectId });
    assert.equal(cloned.conversations[0].projectId, cloned.project.id);
    assert.equal(cloned.project.files[0].text, projectSourceText);
    const archive = path.join(stage, 'project.zip');
    await invokeNative('project_export', { id: cloned.project.id, path: archive });
    assert.equal((await readFile(archive)).subarray(0, 2).toString(), 'PK');
    await invokeNative('project_delete', { projectId: cloned.project.id, deleteChats: true });
    await invokeNative('project_delete', { projectId, deleteChats: false });
    const detached = JSON.parse(await readFile(attachmentRecordPath, 'utf8'));
    assert.equal(detached.projectId, undefined);
    assert.equal(detached.ownSystemPrompt, 'Native chat own prompt');
    assert.equal(detached.options.systemPrompt, 'Native chat own prompt');
    assert.equal(detached.attachments.length, 2);
    assert.equal(await readFile(projectSource, 'utf8'), projectSourceText);
    assert.ok(!(await readdir(projectsRoot)).includes(projectId));
    await reloadPage();
    await until(
      () => evaluate(`!!document.querySelector('[title="Attachment contract"]')`),
      'detached conversation reloaded from native storage',
    );
    await evaluate(`document.querySelector('[title="Attachment contract"]').click()`);
    await evaluate(
      `document.querySelector('[aria-label="Options for Attachment contract"]').click()`,
    );
    await until(
      () => evaluate('!!document.querySelector(".chat-menu")'),
      'native conversation menu',
    );
    await evaluate(
      `document.querySelector('[role="menuitem"][aria-label="Delete Attachment contract"]').click()`,
    );
    await until(
      () => evaluate('!!document.querySelector(".confirmation .danger-button")'),
      'native delete confirmation',
    );
    await evaluate('document.querySelector(".confirmation .danger-button").click()');
    await until(
      () => evaluate('!document.querySelector(".confirmation")'),
      'native attachment deletion',
    );
    assert.ok(!(await readdir(history)).includes(attachmentChatId));
    await evaluate(`document.querySelector('[title="Native test question"]').click()`);
    await sendMessage('oom-stream');
    await until(
      () =>
        evaluate(
          'document.querySelectorAll(".assistant .markdown")[1]?.textContent === "caffè ☕"',
        ),
      'partial response before backend failure',
    );
    await writeFile(path.join(stage, 'request.json.continue'), '');
    await until(
      () =>
        evaluate(
          'document.querySelector(".local-badge")?.textContent === "Needs restart" && document.querySelector(".workspace-feedback")?.textContent.includes("Not enough memory")',
        ),
      'fatal backend error despite successful health checks',
    );
    await until(async () => {
      const failed = JSON.parse(await readFile(conversationFile, 'utf8'));
      return failed.messages[3]?.status === 'error' && failed.messages[3]?.content === 'caffè ☕';
    }, 'saved partial response after OOM');
    assert.equal(await evaluate('document.querySelector(".send-button").disabled'), true);
    await evaluate('document.querySelector(".local-badge").click()');
    await evaluate('document.querySelector(".danger-button").click()');
    await evaluate('document.querySelector(".confirmation .danger-button").click()');
    await until(
      () => evaluate('document.querySelector(".local-badge")?.textContent === "Stopped"'),
      'owned server shutdown',
    );
    await until(
      () => evaluate('!document.querySelector(".confirmation")'),
      'completed stop confirmation',
    );
    await evaluate('document.querySelector(".panel-heading button").click()');
    await evaluate('document.querySelector(".model-picker-trigger").click()');
    await evaluate('document.querySelector(".panel .primary-button").click()');
    await until(
      () => evaluate('document.querySelector(".local-badge")?.textContent === "Ready"'),
      'server restart',
    );
    await until(
      () => evaluate('!document.querySelector(".workspace-feedback")'),
      'fresh server without stale failure',
    );
    const historyBeforeTemporary = (await readdir(history)).sort();
    const originalConversation = await readFile(conversationFile, 'utf8');
    await evaluate(
      'document.dispatchEvent(new KeyboardEvent("keydown", {key:"N", ctrlKey:true, shiftKey:true, bubbles:true}))',
    );
    await until(
      () => evaluate('!!document.querySelector(".workspace.is-temporary .temp-status")'),
      'native temporary chat',
    );
    await until(
      () => evaluate('document.querySelector(".local-badge")?.textContent === "Ready"'),
      'temporary server with RAM cache disabled',
    );
    await sendMessage('hello');
    await until(
      () =>
        evaluate(
          'document.querySelector(".assistant .markdown")?.textContent === "caffè ☕" && !document.querySelector(".send-button.stop")',
        ),
      'temporary response kept in memory',
    );
    assert.deepEqual((await readdir(history)).sort(), historyBeforeTemporary);
    assert.equal(await readFile(conversationFile, 'utf8'), originalConversation);
    await writeFile(
      path.join(desktop, 'test-results/native-temporary.png'),
      Buffer.from(await screenshot(), 'base64'),
    );
    await evaluate(
      'window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {event:"tauri://close-requested", payload:null})',
    );
    await until(
      () =>
        evaluate(
          'document.querySelector(".confirmation h2")?.textContent === "Quit and erase this temporary chat?"',
        ),
      'native temporary window-close confirmation',
    );
    await evaluate(
      'Array.from(document.querySelectorAll(".confirmation button")).find(button => button.textContent === "Cancel").click()',
    );
    assert.equal(app.exitCode, null);
    assert.equal(await evaluate('!!document.querySelector(".temp-status")'), true);
    await clickControl('button-new-chat');
    await until(
      () => evaluate('!!document.querySelector(".confirmation .danger-button")'),
      'temporary erase confirmation',
    );
    await evaluate('document.querySelector(".confirmation .danger-button").click()');
    await until(
      () =>
        evaluate(
          '!document.querySelector(".temp-status") && !document.querySelector(".confirmation") && document.querySelector(".local-badge")?.textContent === "Ready"',
        ),
      'temporary slot erased and normal server restored',
    );
    assert.equal(await readFile(path.join(stage, 'request.json.erase'), 'utf8'), 'slot 7 erased');
    assert.deepEqual((await readdir(history)).sort(), historyBeforeTemporary);
    await evaluate(
      `Array.from(document.querySelectorAll('.conversation-row > button')).find(button => button.title === ${JSON.stringify(JSON.parse(originalConversation).title)}).click()`,
    );
    if (process.env.STRAGGLER_MEASURE_ORB === '1') {
      await evaluate(`(${installChatMeasurement.toString()})()`);
      await sendMessage('animation-performance');
      await until(
        () => evaluate('!!document.querySelector(".message.assistant:last-child .markdown h2")'),
        'long fixture response started',
      );
      await until(
        () => evaluate(`!document.querySelector('[aria-label="Stop response"]')`),
        'long fixture response completed',
      );
      assert.equal(
        await evaluate(
          'document.querySelectorAll(".message.assistant:last-child .markdown strong").length',
        ),
        80,
      );
    }
    await sendMessage('wait');
    // The earlier OOM response has the same text until the new stream renders.
    await until(
      () =>
        evaluate(
          'document.querySelector(".message.assistant:has(.typing-indicator) .markdown")?.textContent === "caffè ☕"',
        ),
      'active partial response',
    );
    assert.equal(
      await evaluate(
        'document.querySelector(".composer .rich-composer-field").getAttribute("aria-disabled") === "true"',
      ),
      false,
    );
    await fillField('.composer .rich-composer-field', 'Next native question');
    assert.equal(
      await evaluate('document.querySelector(".composer .rich-composer-field").textContent'),
      'Next native question',
    );
    if (process.env.STRAGGLER_MEASURE_ORB === '1') {
      await measureNativeChat({
        pid: app.pid,
        evaluate,
        until,
        hide: () =>
          evaluate('window.__TAURI_INTERNALS__.invoke("test_window_visibility",{visible:false})'),
        output: path.join(desktop, 'test-results/native-orb-cpu.json'),
      });
    }
    if (
      process.env.STRAGGLER_TEST_SHUTDOWN === 'signal' ||
      process.env.STRAGGLER_MEASURE_ORB === '1'
    ) {
      app.kill('SIGTERM');
    } else {
      await evaluate(
        'window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {event:"tauri://close-requested", payload:null})',
      );
      await until(
        () =>
          evaluate(
            'document.querySelector(".confirmation h2")?.textContent === "Close Straggler?"',
          ),
        'window close confirmation',
      );
      await evaluate(
        'Array.from(document.querySelectorAll(".confirmation button")).find(button => button.textContent === "Cancel").click()',
      );
      assert.equal(app.exitCode, null);
      assert.equal(
        await evaluate('document.querySelector(".composer .rich-composer-field").textContent'),
        'Next native question',
      );
      await evaluate(
        'window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {event:"tauri://close-requested", payload:null})',
      );
      await until(
        () => evaluate('!!document.querySelector(".confirmation .danger-button")'),
        'second close confirmation',
      );
      await evaluate('document.querySelector(".confirmation .danger-button").click()');
    }
    await until(() => app.exitCode !== null, 'native window exit');
    const final = JSON.parse(await readFile(conversationFile, 'utf8'));
    if (
      process.env.STRAGGLER_TEST_SHUTDOWN !== 'signal' &&
      process.env.STRAGGLER_MEASURE_ORB !== '1'
    ) {
      assert.equal(final.messages[5].status, 'stopped');
      assert.equal(final.messages[5].content, 'caffè ☕');
    }
    const released = net.createServer();
    released.listen(port, '127.0.0.1');
    await once(released, 'listening');
    await new Promise((resolve) => released.close(resolve));
    assert.equal(await readFile(forbiddenCommands, 'utf8').catch(() => ''), '');
    console.log(
      `PASS: native desktop without launcher or utility subprocesses, real Tauri/WebKit window, verified local Hub download, mock web search with normalized sources, temporary chat disposal, discovery, readiness, IPC streaming, saved response, fatal OOM recovery, confirmed Stop, restart and server cleanup on ${process.env.STRAGGLER_TEST_SHUTDOWN === 'signal' || process.env.STRAGGLER_MEASURE_ORB === '1' ? 'SIGTERM' : 'confirmed close (including canceled close and saved partial response)'}`,
    );
    console.log(
      'Screenshots: test-results/native-chat.png, test-results/native-project.png and test-results/native-web-search.png (test services; no model inference)',
    );
  }
} catch (error) {
  const appLog = await readFile(path.join(stage, 'app.log'), 'utf8').catch(() => '');
  console.error(appLog);
  try {
    const evidence = path.join(desktop, 'test-results');
    await mkdir(evidence, { recursive: true });
    await writeFile(path.join(evidence, 'native-failure.log'), appLog);
    if (inspectPage) {
      const page = await inspectPage(`({
        text: document.body.innerText,
        details: [...document.querySelectorAll('.feedback-details pre')].map(node => node.textContent)
      })`);
      const status = await inspectPage('window.__TAURI_INTERNALS__.invoke("server_status")').catch(
        (failure) => ({ error: String(failure) }),
      );
      const launch = await readFile(path.join(stage, 'launch.json'), 'utf8').catch(() => null);
      const diagnostic = JSON.stringify(
        { error: String(error), ports: fixturePorts, page, status, launch },
        null,
        2,
      );
      console.error(diagnostic);
      await writeFile(path.join(evidence, 'native-failure.json'), diagnostic);
      const shot = await captureScreenshot();
      await writeFile(path.join(evidence, 'native-failure.png'), Buffer.from(shot, 'base64'));
    }
  } catch (diagnosticError) {
    console.error('Could not capture native failure evidence:', diagnosticError);
  }
  throw error;
} finally {
  await releasePortReservations();
  await cloudFixture?.close();
  if (hubFixture && hubFixture.exitCode === null) {
    hubFixture.kill('SIGTERM');
    await once(hubFixture, 'exit');
  }
  if (driver && session && app?.exitCode === null) {
    await fetch(`${driver}/session/${session}`, {
      method: 'DELETE',
      signal: AbortSignal.timeout(1000),
    }).catch(() => {});
  }
  if (app && app.exitCode === null) {
    app.kill('SIGTERM');
    await once(app, 'exit');
  }
  await rm(stage, { recursive: true, force: true });
}
