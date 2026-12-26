import { expect, test, vi } from 'vitest';
import { historyWindow, fitHistory, historyMode } from '../src/domain/historyWindow';
import { newConversation, type Message } from '../src/domain/types';
import { assembleProjectRequest } from '../src/domain/projectContext';
import { retrievalQuery } from '../src/domain/fileRetrieval';

const previous = Array.from({ length: 8 }, (_, index): Message => ({
  id: String(index),
  role: index % 2 ? 'assistant' : 'user',
  content: 'Turn ' + index,
  reasoning: '',
  status: 'complete',
}));

test('a count caps prior messages at a user boundary even without a known capacity', async () => {
  const count = vi.fn(async () => ({ tokens: 1 }));
  for (const [mode, length] of [
    ['0', 0],
    ['1', 0],
    ['3', 2],
    ['6', 6],
    ['100', 8],
    ['auto', 8],
  ] as const) {
    const { messages: selected } = await fitHistory(historyWindow(previous, mode), null, count);
    expect(selected).toEqual(previous.slice(previous.length - length));
  }
  expect(count).not.toHaveBeenCalled();
  expect(historyMode(newConversation())).toBe('full');
});

test('Auto and a fixed maximum both leave room for the draft, instructions and reply', async () => {
  for (const mode of ['auto', '6']) {
    const window = historyWindow(previous, mode);
    const measure = async (messages: Message[]) => ({ tokens: messages.length * 50 + 100 });
    expect(await fitHistory(window, 300, measure)).toEqual({
      messages: previous.slice(-4),
      estimate: { tokens: 300 },
    });
    expect((await fitHistory(window, 299, measure)).messages).toEqual(previous.slice(-2));
    expect((await fitHistory(window, 99, measure)).messages).toEqual([]);
  }
});

test('a rejected partial response and its question do not displace a usable exchange', async () => {
  const history = [
    ...previous.slice(0, -1),
    { ...previous[7], status: 'error' as const, error: 'exceed_context_size_error: Too long' },
  ];
  const { messages: selected } = await fitHistory(historyWindow(history, '2'), null, async () => ({
    tokens: 0,
  }));
  expect(selected).toEqual(previous.slice(4, 6));
});

test('limited requests preserve instructions, pause summaries and limit follow-up searches', async () => {
  const chat = {
    ...newConversation('0'),
    ownSystemPrompt: 'Instructions',
    messages: previous,
    summary: { throughMessageId: '3', text: 'Saved summary', model: 'fixture', createdAt: 1 },
  };
  const question = { ...previous[0], id: 'draft', content: 'And now?' };
  const { messages: selected } = await fitHistory(
    historyWindow(previous, historyMode(chat)),
    null,
    async () => ({ tokens: 0 }),
  );
  const history = [...selected, question];
  expect(retrievalQuery(question.content, history)).toBe(question.content);
  expect(assembleProjectRequest(chat, history)).toEqual([
    { role: 'system', content: 'Instructions' },
    { role: 'user', content: 'And now?' },
  ]);
  expect(assembleProjectRequest(chat, [...previous, question])[1].content).toBe('Turn 0');
  expect(
    assembleProjectRequest({ ...chat, options: undefined }, [...previous, question])[1].content,
  ).toContain('Saved summary');
  expect(chat.messages).toHaveLength(8);
});
