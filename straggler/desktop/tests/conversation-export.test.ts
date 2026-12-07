import { describe, expect, it } from 'vitest';
import {
  exportFileName,
  serializeConversation,
  serializeConversationMarkdown,
} from '../src/domain/conversationExport';
import type { Conversation } from '../src/domain/types';
import { newConversation } from '../src/domain/types';
import { defaultSettings } from '../src/services/fixtures';
import { moveConversationToProject, removeConversationFromProject } from '../src/domain/projects';
import type { Project } from '../src/domain/projects';

function conversation(): Conversation {
  return {
    ...newConversation(),
    title: 'A local chat',
    createdAt: 1,
    model: '/example/model.gguf',
    messages: [
      {
        id: 'user',
        role: 'user' as const,
        content: 'Question ☕',
        reasoning: '',
        status: 'complete' as const,
      },
      {
        id: 'response',
        role: 'assistant' as const,
        content: '**Partial** answer',
        reasoning: 'Private reasoning',
        status: 'stopped' as const,
        metrics: { outputTokens: 12 },
      },
    ],
  };
}

describe('Straggler conversation export version 1', () => {
  it('exports only the defined public fields without private reasoning or request options', () => {
    const chat = conversation();
    const result = JSON.parse(serializeConversation(chat, false, '2026-11-11T00:00:00Z'));
    expect(result).toEqual({
      format: 'mir.cpp/conversation',
      version: 1,
      exportedAt: '2026-11-11T00:00:00Z',
      includesReasoning: false,
      conversation: {
        title: chat.title,
        createdAt: '1970-01-01T00:00:00.001Z',
        model: chat.model,
        messages: [
          { role: 'user', content: 'Question ☕' },
          { role: 'assistant', content: '**Partial** answer', model: chat.model },
        ],
      },
    });
    expect(chat.messages[1].reasoning).toBe('Private reasoning');
  });
  it('includes reasoning only on assistant messages and only when requested', () => {
    const result = JSON.parse(serializeConversation(conversation(), true, 'now'));
    expect(result.includesReasoning).toBe(true);
    expect(result.conversation.messages[1].reasoning_content).toBe('Private reasoning');
    expect(result.conversation.messages[0].reasoning_content).toBeUndefined();
  });
  it('exports linked-file recipient IDs in both JSON formats', () => {
    const chat = {
      ...conversation(),
      localFiles: true,
      localFileProviders: ['openrouter', 'mistral'],
    };
    for (const includeReasoning of [false, true]) {
      const { conversation: exported } = JSON.parse(
        serializeConversation(chat, includeReasoning, 'now'),
      );
      expect(exported.localFiles).toBe(true);
      expect(exported.localFileProviders).toEqual(['openrouter', 'mistral']);
    }
  });
  it('includes an effective system prompt, respecting explicit empty overrides', () => {
    const chat = conversation();
    const settings = { ...defaultSettings, chat_system_prompt: 'Default instructions' };
    expect(
      JSON.parse(serializeConversation(chat, false, 'now', settings)).conversation.messages[0],
    ).toEqual({ role: 'system', content: 'Default instructions' });
    chat.options = { systemPrompt: '', reasoning: 'off', effort: 'auto' };
    expect(
      JSON.parse(serializeConversation(chat, false, 'now', settings)).conversation.messages[0].role,
    ).toBe('user');
  });
  it('sanitizes filenames without losing Unicode or creating paths', () => {
    expect(exportFileName('../A/B\\C: café?')).toBe('A B C  café.json');
    expect(exportFileName('...')).toBe('conversation.json');
    expect(exportFileName('Saved.json')).toBe('Saved.json');
    expect(exportFileName('☕'.repeat(200))).toBe('☕'.repeat(66) + '.json');
    expect(new TextEncoder().encode(exportFileName('😀'.repeat(200))).length).toBeLessThanOrEqual(
      205,
    );
  });
});

describe('Markdown conversation export', () => {
  it('keeps the original message Markdown and excludes private chat data', () => {
    const chat = conversation();
    chat.title = 'Caffè [notes]\n# Follow-up';
    chat.options = { systemPrompt: 'Private prompt', reasoning: null, effort: null };
    chat.attachments = [
      {
        id: 'image',
        name: 'private.png',
        extension: 'png',
        size: 42,
        text: 'Private attachment text',
        image: {
          width: 30,
          height: 20,
          resized: false,
          thumbnail: 'data:image/png;base64,private',
        },
      },
    ];
    const answer = '**Partial** answer\n\n```ts\n  const n = 2;\n```\n\n| n |\n| --- |\n| $2$ |  ';
    chat.messages[1].content = answer;

    expect(serializeConversationMarkdown(chat)).toBe(
      `# Caffè \\[notes\\] \\# Follow-up\n\n## User\n\nQuestion ☕\n\n## Assistant\n\n${answer}\n`,
    );
  });

  it('suggests a safe Markdown filename with a single extension', () => {
    expect(exportFileName('../A/B: café.MD', 'md')).toBe('A B  café.md');
    expect(exportFileName('...', 'md')).toBe('conversation.md');
    expect(exportFileName('😀'.repeat(200), 'md')).toBe(`${'😀'.repeat(50)}.md`);
  });

  it.each([
    ['backticks', '````ts\nconst n = 2;\n```\n', '````'],
    ['tildes', '  ~~~text\r\nAn unfinished reply', '\n~~~'],
  ])('closes an unfinished %s fence before a later message', (_style, partial, closing) => {
    const chat = conversation();
    chat.messages[1].content = partial;
    chat.messages.push({ ...chat.messages[0], id: 'follow-up', content: 'Follow-up' });

    expect(serializeConversationMarkdown(chat)).toContain(
      `## Assistant\n\n${partial}${closing}\n\n## User\n\nFollow-up\n`,
    );
  });

  it('leaves completed fences and the final message unchanged', () => {
    const chat = conversation();
    chat.messages[0].content = '```text\nQuestion\n```';
    chat.messages[1].content = '~~~text\nPartial answer';

    expect(serializeConversationMarkdown(chat)).toBe(
      '# A local chat\n\n## User\n\n```text\nQuestion\n```\n\n## Assistant\n\n~~~text\nPartial answer\n',
    );
  });
});

it('excludes attachment text and preserves per-response model metadata', () => {
  const chat = {
    ...conversation(),
    attachments: [
      {
        id: 'attachment',
        name: 'notes.txt',
        extension: 'txt' as const,
        size: 12,
        text: 'Attachment-only text',
      },
    ],
  };
  chat.messages[1] = { ...chat.messages[1], model: 'earlier.gguf' };
  const output = serializeConversation(chat, false, 'now');
  expect(output).not.toContain('Attachment-only text');
  expect(output).not.toContain('notes.txt');
  expect(JSON.parse(output).conversation.messages[1].model).toBe('earlier.gguf');
});

describe('project conversation exports', () => {
  const project: Project = {
    id: 'project',
    name: 'Project name is not exported',
    description: 'Project description is not exported',
    instructions: 'Current project instructions',
    starred: true,
    archived: false,
    createdAt: 1,
    updatedAt: 2,
    files: [
      {
        id: 'project-file',
        name: 'project-file.txt',
        extension: 'txt',
        size: 12,
        text: 'Project file text is not exported',
        included: true,
      },
    ],
  };

  it.each([false, true])(
    'keeps the version 1 format and follows project moves and removal (reasoning %s)',
    (includesReasoning) => {
      const original = {
        ...conversation(),
        options: { systemPrompt: 'Stored own instructions', reasoning: null, effort: null },
      };
      const member = moveConversationToProject(original, project, 3);
      const output = serializeConversation(
        member,
        includesReasoning,
        'now',
        defaultSettings,
        project,
      );
      const parsed = JSON.parse(output);
      expect(parsed.format).toBe('mir.cpp/conversation');
      expect(parsed.version).toBe(1);
      expect(parsed.includesReasoning).toBe(includesReasoning);
      expect(parsed.conversation.messages[0]).toEqual({
        role: 'system',
        content: `${project.instructions}\n\n${original.options.systemPrompt}`,
      });
      expect(Object.keys(parsed.conversation).sort()).toEqual([
        'createdAt',
        'messages',
        'model',
        'title',
      ]);
      expect(parsed.conversation.messages[2].reasoning_content).toBe(
        includesReasoning ? 'Private reasoning' : undefined,
      );
      for (const excluded of [
        project.name,
        project.description,
        project.files[0].name,
        project.files[0].text,
        'projectId',
        'ownSystemPrompt',
      ])
        expect(output).not.toContain(excluded);

      const destination = {
        ...project,
        id: 'destination',
        instructions: 'Destination instructions',
      };
      const moved = moveConversationToProject(member, destination, 4);
      expect(
        JSON.parse(
          serializeConversation(moved, includesReasoning, 'now', defaultSettings, destination),
        ).conversation.messages[0],
      ).toEqual({ role: 'system', content: 'Destination instructions\n\nStored own instructions' });

      const removed = removeConversationFromProject(moved, 5);
      expect(
        JSON.parse(serializeConversation(removed, includesReasoning, 'now', defaultSettings))
          .conversation.messages[0],
      ).toEqual({ role: 'system', content: original.options.systemPrompt });
      expect(member.ownSystemPrompt).toBe(original.options.systemPrompt);
    },
  );

  it.each([false, true])(
    'exports current project instructions with the applied Settings prompt (reasoning %s)',
    (includesReasoning) => {
      const chat = moveConversationToProject(conversation(), project, 3);
      const changed = {
        ...project,
        instructions: 'Instructions edited after the earlier response',
      };
      const settings = { ...defaultSettings, chat_system_prompt: 'Applied Settings prompt' };
      expect(
        JSON.parse(serializeConversation(chat, includesReasoning, 'now', settings, changed))
          .conversation.messages[0],
      ).toEqual({
        role: 'system',
        content: 'Instructions edited after the earlier response\n\nApplied Settings prompt',
      });
      expect(
        JSON.parse(
          serializeConversation(chat, includesReasoning, 'now', settings, {
            ...changed,
            instructions: '',
          }),
        ).conversation.messages[0],
      ).toEqual({ role: 'system', content: settings.chat_system_prompt });
    },
  );

  it('exports a combined prompt at the import byte limit and reports larger prompts', () => {
    const chat = moveConversationToProject(conversation(), project, 3);
    const settings = { ...defaultSettings, chat_system_prompt: 'é'.repeat(16383) };
    const atLimit = { ...project, instructions: 'é'.repeat(16384) };
    const exported = JSON.parse(serializeConversation(chat, false, 'now', settings, atLimit));
    const prompt = exported.conversation.messages[0].content;
    expect(new TextEncoder().encode(prompt).length).toBe(65536);
    expect(() =>
      serializeConversation(chat, false, 'now', settings, {
        ...atLimit,
        instructions: atLimit.instructions + 'x',
      }),
    ).toThrow('exceeds the JSON import limit');
  });
});

it('exports image names as explicit text placeholders without changing the v1 schema', () => {
  const chat = conversation();
  chat.attachments = [
    {
      id: 'image',
      name: 'diagram.png',
      extension: 'png',
      size: 42,
      text: '[Image: diagram.png]',
      image: { width: 30, height: 20, resized: false, thumbnail: 'data:image/png;base64,private' },
    },
  ];
  const output = serializeConversation(chat, false, '2026-11-19T00:00:00Z');
  const value = JSON.parse(output);
  expect(value.format).toBe('mir.cpp/conversation');
  expect(value.version).toBe(1);
  expect(value.conversation.messages[0].content).toContain(
    '[Image: diagram.png — image data not included in this export]',
  );
  expect(output).not.toContain('base64');
  expect(value.conversation).not.toHaveProperty('attachments');
});
