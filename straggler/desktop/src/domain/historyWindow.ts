import { withoutRejectedPartialExchanges } from './chat';
import type { Conversation, Message } from './types';

export function historyMode(chat: Conversation) {
  return chat.options?.history ?? 'full';
}

// Keep the draft separate. Each candidate starts at a user message, so a
// numeric maximum can leave one slot unused rather than orphaning an answer.
export function historyWindow(previous: Message[], mode: string) {
  const eligible = withoutRejectedPartialExchanges(previous).filter(
    (message) =>
      message.content.trim() && !(message.role === 'assistant' && message.status === 'error'),
  );
  const limit = mode === 'auto' ? eligible.length : Number(mode);
  const starts = [eligible.length];
  for (let i = eligible.length - 1; i >= 0 && eligible.length - i <= limit; i--) {
    if (eligible[i].role === 'user') starts.push(i);
  }
  const candidate = (index: number) => eligible.slice(starts[index]);
  const maximum = starts.length - 1;
  return { candidate, maximum };
}

type HistoryWindow = ReturnType<typeof historyWindow>;

// Try the requested count first. Only oversized prompts need a binary search.
// Index zero always keeps the current question for the normal overflow check.
export async function fitHistory<T extends { tokens: number }>(
  window: HistoryWindow,
  budget: number | null,
  measure: (previous: Message[]) => Promise<T>,
  stopped: () => boolean = () => false,
) {
  let high = window.maximum;
  const messages = window.candidate(high);
  if (budget === null || !high) return { messages, estimate: undefined };
  const estimate = await measure(messages);
  if (estimate.tokens <= budget) return { messages, estimate };

  let low = 0;
  let best: T | undefined;
  while (low + 1 < high && !stopped()) {
    const middle = Math.floor((low + high) / 2);
    const count = await measure(window.candidate(middle));
    if (count.tokens <= budget) {
      low = middle;
      best = count;
    } else high = middle;
  }
  return { messages: window.candidate(low), estimate: best };
}
