import type { Project } from '../../src/domain/projects';
import type { Conversation } from '../../src/domain/types';

export const ids = {
  research: '10000000-0000-4000-8000-000000000001',
  server: '10000000-0000-4000-8000-000000000002',
  product: '10000000-0000-4000-8000-000000000003',
  archived: '10000000-0000-4000-8000-000000000004',
  ownChat: '20000000-0000-4000-8000-000000000001',
  memberChat: '20000000-0000-4000-8000-000000000002',
  otherChat: '20000000-0000-4000-8000-000000000003',
};

export function projects(): Project[] {
  const base = {
    description: '',
    instructions: '',
    starred: false,
    archived: false,
    createdAt: 1,
    updatedAt: 1,
    files: [],
  };
  return [
    {
      ...base,
      id: ids.research,
      name: 'Thesis research',
      description: 'Sources and chapter planning',
      instructions: 'Use the research project instructions.',
      starred: true,
      updatedAt: 40,
      files: [
        {
          id: '30000000-0000-4000-8000-000000000001',
          name: 'notes.md',
          extension: 'md',
          size: 24,
          text: 'Included research notes.',
          included: true,
        },
        {
          id: '30000000-0000-4000-8000-000000000002',
          name: 'excluded.txt',
          extension: 'txt',
          size: 20,
          text: 'Excluded project text.',
          included: false,
        },
      ],
    },
    { ...base, id: ids.server, name: 'Home server setup', starred: true, updatedAt: 20 },
    { ...base, id: ids.product, name: 'Product launch brief', updatedAt: 30 },
    { ...base, id: ids.archived, name: 'Recipe collection', archived: true, updatedAt: 10 },
  ];
}

export function chat(id: string, title: string, projectId?: string): Conversation {
  return {
    id,
    title,
    createdAt: 1,
    updatedAt: 10,
    model: '/fixture/models/example.gguf',
    ...(projectId ? { projectId } : {}),
    messages: [
      {
        id: `${id.slice(0, -1)}4`,
        role: 'user',
        content: 'Earlier question',
        reasoning: '',
        status: 'complete',
      },
      {
        id: `${id.slice(0, -1)}5`,
        role: 'assistant',
        content: 'Earlier answer',
        reasoning: 'Earlier reasoning',
        status: 'complete',
      },
    ],
  };
}

export function history(): Conversation[] {
  return [
    {
      ...chat(ids.ownChat, 'A chat with its own prompt'),
      options: { systemPrompt: 'Stored own instructions.', reasoning: null, effort: null },
    },
    chat(ids.memberChat, 'Existing research chat', ids.research),
    chat(ids.otherChat, 'Another research chat', ids.research),
  ];
}
