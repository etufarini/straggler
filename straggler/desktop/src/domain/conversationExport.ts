import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { resolveProjectSystemPrompt } from './projectContext';
import type { Project } from './projects';
import { systemPromptError } from './systemPrompts';
import type { Conversation, Settings } from './types';

export type ConversationExportKind = 'json' | 'json-with-reasoning' | 'markdown';
export type ConversationExportExtension = 'json' | 'md';

const markdownParser = unified().use(remarkParse);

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

function closeFenceBeforeHeading(content: string): string {
  if (!/`{3}|~{3}/.test(content)) return content;
  // A following heading remains part of the last code block if its fence is open.
  const lastBlock = markdownParser.parse(`${content}\n\n##`).children.at(-1);
  if (lastBlock?.type !== 'code' || lastBlock.position?.start.offset === undefined) return content;
  const fence = /^(?:`{3,}|~{3,})/.exec(content.slice(lastBlock.position.start.offset))?.[0];
  if (!fence) return content;
  const lineBreak = /[\r\n]$/.test(content) ? '' : '\n';
  return `${content}${lineBreak}${fence}`;
}

export function serializeConversationMarkdown(conversation: Conversation): string {
  // Titles are plain text. Keep them on one line and escape Markdown within the heading.
  const title = conversation.title
    .replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
    .trim()
    .replace(/[\\`*_#[\]<>~$&]/g, '\\$&');
  const sections = [`# ${title || 'Conversation'}`];
  for (const [index, message] of conversation.messages.entries()) {
    const role = message.role === 'user' ? 'User' : 'Assistant';
    const content =
      index + 1 < conversation.messages.length
        ? closeFenceBeforeHeading(message.content)
        : message.content;
    sections.push(content ? `## ${role}\n\n${content}` : `## ${role}`);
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
  return (
    JSON.stringify(
      conversationRecord(conversation, includesReasoning, exportedAt, settings, project),
      null,
      2,
    ) + '\n'
  );
}

export function conversationRecord(
  conversation: Conversation,
  includesReasoning: boolean,
  exportedAt: string,
  settings?: Settings,
  project?: Project,
) {
  const systemPrompt = resolveProjectSystemPrompt(conversation, settings, project);
  if (conversation.projectId && systemPromptError(systemPrompt))
    throw new Error(
      'The combined system prompt exceeds the JSON import limit of 65536 UTF-8 bytes. Shorten it or export a Markdown transcript.',
    );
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
  return {
    format: 'mir.cpp/conversation',
    version: 1,
    exportedAt,
    includesReasoning,
    conversation: {
      title: conversation.title,
      ...(conversation.tags?.length ? { tags: conversation.tags } : {}),
      createdAt: new Date(conversation.createdAt).toISOString(),
      model: conversation.model,
      ...(conversation.localFiles ? { localFiles: true } : {}),
      ...(conversation.localFileProviders?.length
        ? { localFileProviders: conversation.localFileProviders }
        : {}),
      messages,
    },
  };
}
