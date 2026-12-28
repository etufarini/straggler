import type { Conversation, Message, Settings } from '../../domain/types';
import type { Project } from '../../domain/projects';
import { assembleProjectRequest, passageContext } from '../../domain/projectContext';
import { planFiles, retrievalQuery, selectPassages } from '../../domain/fileRetrieval';
import type { FilePlan, PassageSet } from '../../domain/fileRetrieval';
import {
  estimatePromptTokens,
  estimateTextTokens,
  projectService,
  searchAttachments,
} from '../../services/desktop';

export async function retrieveFiles({
  current,
  history,
  settings,
  project,
  query,
  available,
  fileAllowance,
  inputLimit,
  temporary,
  reasoningProviderId,
}: {
  current: Conversation;
  history: Message[];
  settings?: Settings;
  project?: Project;
  query: string;
  available: number;
  fileAllowance: number;
  inputLimit: number;
  temporary: boolean;
  reasoningProviderId?: string;
}) {
  const request = (turns: Message[], full?: FilePlan['full'], sources?: PassageSet) =>
    assembleProjectRequest(
      current,
      turns,
      settings,
      project,
      sources?.project ?? [],
      sources?.attachments ?? [],
      reasoningProviderId,
      full,
    );
  const resources = (full?: FilePlan['full']) =>
    request([], full)
      .map((m) => m.content)
      .join('\n\n');
  const measure = async (full?: FilePlan['full'], sources?: PassageSet) => {
    const [files, prompt] = await Promise.all([
      estimateTextTokens(
        [resources(full), passageContext(sources?.project, sources?.attachments)]
          .filter(Boolean)
          .join('\n\n'),
      ),
      estimatePromptTokens(request(history, full, sources)),
    ]);
    return Math.min(available - files.tokens, inputLimit - prompt.tokens);
  };
  const room = Math.min(
    fileAllowance,
    inputLimit - (await estimatePromptTokens(request(history))).tokens,
  );
  let plan = planFiles(project, current.attachments, query, room);
  let remaining = room;
  if (plan.full.project.size || plan.full.attachments.size) {
    remaining = await measure(plan.full);
    // A tokenizer can charge more than the preview estimate. Revert to retrieval
    // if complete files would exhaust the space for the actual question.
    if (remaining < Math.min(96, room / 2)) {
      plan = planFiles(project, current.attachments, query, 0);
      remaining = room;
    }
  }
  const terms = retrievalQuery(query, history);
  const methods: Partial<Record<'project' | 'attachments', 'Enhanced' | 'Standard'>> = {};
  const { hits, found } = await selectPassages(
    plan,
    remaining,
    async (scope, selection, budget) => {
      const result = await (scope === 'project' && project
        ? projectService.search(project.id, terms, budget, selection)
        : searchAttachments(current.id, temporary, terms, budget, selection));
      methods[scope] = result.enhanced ? 'Enhanced' : 'Standard';
      return result.passages;
    },
    async (sources) => -(await measure(plan.full, sources)),
  );
  const status = (scope: 'project' | 'attachments'): 'empty' | 'space' | 'partial' | undefined => {
    if (!plan.search[scope].fileIds.length) return undefined;
    if (!hits[scope].length) return found[scope] || remaining <= 0 ? 'space' : 'empty';
    return plan.search[scope].mode !== 'lookup' ? 'partial' : undefined;
  };
  return {
    messages: request(history, plan.full, hits),
    projectSources: plan.search.project.fileIds.length ? hits.project : undefined,
    attachmentSources: plan.search.attachments.fileIds.length ? hits.attachments : undefined,
    status: { methods, project: status('project'), attachments: status('attachments') },
  };
}
