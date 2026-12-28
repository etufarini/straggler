import { approximateTokens, attachmentBlocks } from './attachments';
import type { Project } from './projects';
import type { Attachment, Message, ProjectPassage } from './types';
import { passageBudgets, passageContext, passageIntro } from './projectContext';

export type SearchMode = 'lookup' | 'compare' | 'overview';
export interface SearchSelection {
  fileIds: string[];
  mode: SearchMode;
}

export type FileScope = 'project' | 'attachments';
export interface FilePlan {
  preferredScope?: FileScope;
  full: Record<FileScope, Set<string>>;
  search: Record<FileScope, SearchSelection>;
}

export function retrievalQuery(question: string, history: Message[]) {
  // A continuation may refer to the preceding question. Never use assistant output,
  // hidden reasoning, or a previous chat to expand a file or web search.
  if (
    !/^(?:e |invece\b|and |what about\b|how about\b|quanto (?:costa|dovrei|devo)\b|how much (?:is it|would i|do i)\b|in quel caso\b|in that case\b)/iu.test(
      question.trim(),
    )
  )
    return question;
  const previous = history
    .slice(0, -1)
    .reverse()
    .find((turn) => turn.role === 'user');
  return previous
    ? question + '\n' + Array.from(previous.content).slice(0, 256).join('')
    : question;
}

const costs = new WeakMap<Attachment, number>();
function fileCost(file: Attachment) {
  let cost = costs.get(file);
  if (cost === undefined) {
    cost = approximateTokens(attachmentBlocks([file]) + '\n\n');
    costs.set(file, cost);
  }
  return cost;
}

export function planFiles(
  project: Project | undefined,
  attachments: Attachment[] | undefined,
  query: string,
  allowance: number,
): FilePlan {
  const lower = query.toLowerCase();
  const mode: SearchMode =
    /\b(?:compare|contrast|differences|confronta|confronto|differenze)\b/u.test(lower)
      ? 'compare'
      : /\b(?:summari[sz]e|summary|overview|riassumi|riassunto|sintesi|riepilogo)\b/u.test(lower)
        ? 'overview'
        : 'lookup';
  const plan: FilePlan = {
    full: { project: new Set(), attachments: new Set() },
    search: { project: { fileIds: [], mode }, attachments: { fileIds: [], mode } },
  };
  const entries = (scope: FileScope, files: Attachment[]) =>
    files.map((file) => ({
      scope,
      file,
      cost: fileCost(file),
      named: lower.includes(file.name.toLowerCase()),
    }));
  const files = [
    ...entries('project', project?.files.filter((f) => f.included) ?? []),
    ...entries('attachments', attachments?.filter((f) => !f.image) ?? []),
  ];
  // Reserve half for retrieval. The measured request, including labels, is checked again on send.
  let remaining = Math.floor(allowance / 2);
  files.sort((a, b) => Number(b.named) - Number(a.named) || a.cost - b.cost);
  for (const { scope, file, cost, named } of files) {
    if (cost <= remaining) {
      plan.full[scope].add(file.id);
      remaining -= cost;
    } else {
      if (named) plan.preferredScope ??= scope;
      plan.search[scope].fileIds.push(file.id);
    }
  }
  return plan;
}

export interface PassageSet {
  project: ProjectPassage[];
  attachments: ProjectPassage[];
}

export function passageCost({ project, attachments }: PassageSet) {
  return approximateTokens(passageContext(project, attachments));
}

// Retrieve each scope once with the whole allowance. If both have hits,
// re-query only the overflowing scope(s) so native clipping retains the match.
export async function selectPassages(
  plan: FilePlan,
  allowance: number,
  search: (
    scope: FileScope,
    selection: SearchSelection,
    budget: number,
  ) => Promise<ProjectPassage[]>,
  measure: (sources: PassageSet) => Promise<number>,
) {
  const scopes = ['project', 'attachments'] as const;
  const hits: PassageSet = { project: [], attachments: [] };
  const load = async (scope: FileScope, budget: number) => {
    const selection = plan.search[scope];
    if (!selection.fileIds.length || budget <= 0) return [];
    return search(scope, selection, budget);
  };
  // A small probe distinguishes an empty search from passages that cannot fit.
  // Native budgets already include labels but not the common citation instructions.
  const overhead = {
    project: approximateTokens(passageIntro('P') + '\n\n'),
    attachments: approximateTokens(passageIntro('A') + '\n\n'),
  };
  if (allowance <= 0) return { hits, found: { project: false, attachments: false } };
  const initial = Math.max(96, allowance - Math.min(overhead.project, overhead.attachments));
  [hits.project, hits.attachments] = await Promise.all(scopes.map((scope) => load(scope, initial)));
  const found = { project: hits.project.length > 0, attachments: hits.attachments.length > 0 };
  const available = { project: hits.project, attachments: hits.attachments };
  const costs = {
    project: passageCost({ ...available, attachments: [] }),
    attachments: passageCost({ ...available, project: [] }),
  };
  let limit = allowance;
  for (let attempt = 0; attempt < 4; attempt++) {
    const budget = passageBudgets(limit, found.project, found.attachments);
    if (costs.project < budget.project) {
      budget.attachments += budget.project - costs.project;
      budget.project = costs.project;
    } else if (costs.attachments < budget.attachments) {
      budget.project += budget.attachments - costs.attachments;
      budget.attachments = costs.attachments;
    }
    // With less than two labels and a short excerpt, keep one useful source.
    if (
      found.project &&
      found.attachments &&
      limit < overhead.project + overhead.attachments + 32
    ) {
      const first = plan.preferredScope ?? 'attachments';
      budget.project = first === 'project' ? limit : 0;
      budget.attachments = first === 'attachments' ? limit : 0;
    }
    await Promise.all(
      scopes.map(async (scope) => {
        if (!found[scope]) return;
        hits[scope] =
          costs[scope] <= budget[scope] || initial === budget[scope] - overhead[scope]
            ? available[scope]
            : await load(scope, budget[scope] - overhead[scope]);
      }),
    );
    if (!hits.project.length && !hits.attachments.length) break;
    const excess = await measure(hits);
    if (excess <= 0) return { hits, found };
    // The backend can count several tokens per character. Scale the native
    // character allowance by the measured ratio instead of subtracting tokens
    // directly from an estimate in a different unit.
    const ratio = allowance / (allowance + excess);
    limit = Math.floor(Math.min(limit, passageCost(hits)) * ratio * 0.95);
  }
  return { hits: { project: [], attachments: [] }, found };
}
