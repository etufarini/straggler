import { resolveProjectSystemPrompt } from './projectContext';
import type { Project } from './projects';
import type { Conversation, Settings } from './types';

export type ConversationExportKind = 'json' | 'json-with-reasoning' | 'markdown';
export type ConversationExportExtension = 'json' | 'md';

export function exportFileName(
  title: string,
  extension: ConversationExportExtension = 'json',
): string {
  const safe = title
    .replace(/[\p{Cc}/\\:*?"<>|]/gu, ' ')
    .trim()
    .replace(/^\.+|[. ]+$/g, '');
  const suffix = `.${extension}`;
  const base = safe.toLowerCase().endsWith(suffix) ? safe.slice(0, -suffix.length) : safe;
  const encoder = new TextEncoder();
  let stem = '';
  let bytes = 0;
  for (const character of base) {
    const characterBytes = encoder.encode(character).length;
    if (bytes + characterBytes > 200) break;
    stem += character;
    bytes += characterBytes;
  }
  stem = stem.trim();
  return `${stem || 'conversation'}${suffix}`;
}

export function serializeConversationMarkdown(conversation: Conversation): string {
  // Titles are plain text. Keep them on one line and escape Markdown within the heading.
  const title = conversation.title
    .replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
    .trim()
    .replace(/[\\`*_#[\]<>~$&]/g, '\\$&');
  const sections = [`# ${title || 'Conversation'}`];
  for (const message of conversation.messages) {
    const role = message.role === 'user' ? 'User' : 'Assistant';
    sections.push(message.content ? `## ${role}\n\n${message.content}` : `## ${role}`);
  }
  return sections.join('\n\n') + '\n';
}

export function serializeConversation(
  conversation: Conversation,
  includesReasoning: boolean,
  exportedAt: string,
  settings?: Settings,
  project?: Project,
): string {
  const systemPrompt = resolveProjectSystemPrompt(conversation, settings, project);
  const messages: { role: string; content: string; model?: string; reasoning_content?: string }[] =
    [];
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
  for (const message of conversation.messages) {
    messages.push({
      role: message.role,
      content: message.content,
      ...(message.role === 'assistant' && (message.model || conversation.model)
        ? { model: message.model || conversation.model! }
        : {}),
      ...(includesReasoning && message.role === 'assistant' && message.reasoning
        ? { reasoning_content: message.reasoning }
        : {}),
    });
  }
  const images = conversation.attachments?.filter((attachment) => attachment.image) ?? [];
  if (images.length) {
    const placeholders = images
      .map((image) => `[Image: ${image.name} — image data not included in this export]`)
      .join('\n');
    const firstUser = messages.find((message) => message.role === 'user');
    if (firstUser) firstUser.content = `${placeholders}\n\n${firstUser.content}`;
    else messages.push({ role: 'user', content: placeholders });
  }
  return (
    JSON.stringify(
      {
        format: 'mir.cpp/conversation',
        version: 1,
        exportedAt,
        includesReasoning,
        conversation: {
          title: conversation.title,
          createdAt: new Date(conversation.createdAt).toISOString(),
          model: conversation.model,
          messages,
        },
      },
      null,
      2,
    ) + '\n'
  );
}
