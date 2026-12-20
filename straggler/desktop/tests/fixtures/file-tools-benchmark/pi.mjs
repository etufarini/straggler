// Optional development benchmark. Pi's only tool is backed by the same disposable guest.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
const generated = new URL('../../../packaging/generated/', import.meta.url);
const resolve = (name) => new URL('pi/node_modules/@earendil-works/' + name, generated);
const { Agent } = await import(resolve('pi-agent-core/dist/index.js'));
const { streamSimple } = await import(resolve('pi-ai/dist/compat.js'));
const { createBashTool } = await import(resolve('pi-coding-agent/dist/index.js'));
const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port < 1 || port > 65535 || process.platform !== 'darwin')
  throw Error('Requires the supervised local server and Apple guest');
const model = {
  id: 'local',
  name: 'local',
  api: 'openai-completions',
  provider: 'local',
  baseUrl: 'http://127.0.0.1:' + port + '/v1',
  reasoning: false,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 65536,
  maxTokens: 1024,
  compat: { supportsDeveloperRole: false, supportsStore: false, maxTokensField: 'max_tokens' },
};
for (const task of JSON.parse(readFileSync(new URL('bash.json', import.meta.url)))) {
  let vm, lines, last;
  const codes = [];
  let verified = false;
  const usage = [];
  async function exchange(request) {
    if (request) vm.stdin.write(JSON.stringify(request) + '\n');
    return JSON.parse((await lines.next()).value);
  }
  const operations = {
    async exec(command, cwd, { onData }) {
      if (codes.length >= 30 || Buffer.byteLength(command) > 8192) throw Error('Command limit');
      if (!vm) {
        const path = (name) => fileURLToPath(new URL('bash/' + name, generated));
        vm = spawn(path('runner'), [path('kernel'), path('initrd.gz')], {
          cwd: '/',
          env: {},
          stdio: ['pipe', 'pipe', 'ignore'],
        });
        lines = createInterface({ input: vm.stdout })[Symbol.asyncIterator]();
        if (
          !(await exchange()).ready ||
          !(await exchange({ files: task.files, writable: true })).ready
        )
          throw Error('Guest unavailable');
      }
      last = await exchange({ command });
      codes.push(last.code);
      verified ||= last.output.trim() === task.answer;
      onData(Buffer.from(last.output));
      return { exitCode: last.code };
    },
  };
  const tool = createBashTool('/workspace', { operations, exposeSessionEnvironment: false });
  const agent = new Agent({
    initialState: { model, tools: [tool], systemPrompt: process.argv[3] },
    streamFn: streamSimple,
    toolExecution: 'sequential',
    getApiKey: () => 'local',
    onPayload: (payload) => ({
      ...payload,
      seed: 42,
      temperature: 0,
      max_tokens: 1024,
      parallel_tool_calls: false,
      ...(process.argv[4] === 'off' && { chat_template_kwargs: { enable_thinking: false } }),
    }),
  });
  agent.subscribe((event) => {
    if (event.type === 'message_end' && event.message.role === 'assistant') {
      const u = event.message.usage;
      usage.push([u.totalTokens - u.output, u.output]);
      if (usage.length > 30) agent.abort();
    }
  });
  const start = performance.now();
  const stop = setTimeout(() => {
    vm?.kill('SIGKILL');
    agent.abort();
  }, 180000);
  try {
    await agent.prompt(task.prompt);
    const final = agent.state.messages.at(-1);
    const answer = final.content
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('')
      .trim();
    const correct =
      answer === task.answer &&
      final.stopReason === 'stop' &&
      codes.at(-1) === 0 &&
      (task.name !== 'compile' || verified) &&
      (task.name === 'recover' || Object.keys(last.changes).length === 0) &&
      (task.name !== 'recover' ||
        (codes[0] !== 0 &&
          last.output === 'PASS-731\n' &&
          Object.keys(last.changes).join() === 'mathlib.py'));
    console.log(
      JSON.stringify({
        agent: 'pi',
        task: task.name,
        correct,
        answer_matches: answer === task.answer,
        verified,
        calls: codes,
        usage,
        ms: Math.round(performance.now() - start),
        finish: final.stopReason,
      }),
    );
  } finally {
    clearTimeout(stop);
    vm?.kill('SIGKILL');
  }
}
