import { useEffect, useMemo, useRef, useState } from 'react';
import type { WorkspaceController } from '../../app/useWorkspace';
import { botService } from '../../services/desktop';
import { errorDetail } from '../../domain/errors';
import type { Bot, Draft, Job, Source, Row, Snapshot } from './domain';
import { botOverview } from './attention';

type Editor = { draft: Draft; source: Source | null; attempted?: boolean; sample?: Row };
export function useBots(c: WorkspaceController) {
  const [bots, setBots] = useState<Bot[]>([]);
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState('');
  const [id, setId] = useState('');
  const [review, setReview] = useState(false);
  const [due, setDue] = useState<string[]>([]);
  function select(id: string, review = false) {
    setId(id);
    setReview(review);
    setError('');
  }
  const [editor, edit] = useState<Editor | null>(null);
  const revision = useRef<number | undefined>(undefined);
  const polling = useRef<Promise<void> | null>(null);
  const cloud = c.cloud.selected;
  const allowed =
    !cloud || c.preferences.cloudBotNoticeSeen?.[cloud.selection.providerId] === cloud.baseUrl;
  const automatic =
    !cloud ||
    (allowed &&
      c.preferences.cloudAutomaticBotNoticeSeen?.[cloud.selection.providerId] === cloud.baseUrl);
  const context = cloud
    ? cloud.model.details.contextSize
    : c.localServerDetails?.runId === c.server.runId
      ? c.localServerDetails?.contextSize
      : null;
  const minimum = c.config?.fileToolMinimumContext ?? 65536;
  const compatible =
    !c.temporary &&
    (cloud ? !!c.cloud.active : c.server.phase === 'ready') &&
    !!context &&
    context >= minimum;
  const ready = compatible && allowed;
  const loading = !cloud && (c.server.phase === 'loading' || c.server.phase === 'stopping');
  const blockedLabel = cloud
    ? compatible
      ? 'Cloud permission required'
      : 'Cloud model required'
    : 'Local model required';
  async function refresh() {
    // User actions need a fresh snapshot after any in-flight read.
    while (polling.current) await polling.current.catch(() => {});
    const read = async () => {
      const data = await botService.request<Snapshot>({
        action: 'list',
        revision: revision.current,
      });
      if (data.bots) {
        setBots(data.bots);
        revision.current = data.revision;
      }
      setDue((previous) =>
        previous.length === data.due.length && previous.every((id, i) => data.due[i] === id)
          ? previous
          : data.due,
      );
      setJob(data.job);
    };
    polling.current = read();
    try {
      await polling.current;
    } finally {
      polling.current = null;
    }
  }
  async function perform(work: () => Promise<unknown>) {
    setError('');
    try {
      await work();
      await refresh();
    } catch (e) {
      setError(errorDetail(e).message);
    }
  }
  const native = c.native;
  const running = !!job;
  const visible = c.panel === 'bots';
  useEffect(() => {
    if (!native) return;
    // Slow snapshots must finish before the next timer tick can supersede them.
    const update = () => {
      if (!polling.current) void refresh().catch((e) => setError(errorDetail(e).message));
    };
    update();
    const timer = setInterval(update, running || visible ? 700 : 8000);
    return () => clearInterval(timer);
  }, [native, running, visible]);
  const overview = useMemo(
    () => botOverview(bots, job, due, ready, loading, automatic, blockedLabel),
    [bots, job, due, ready, loading, automatic, blockedLabel],
  );
  return {
    bots,
    job,
    error,
    setError,
    id,
    select,
    editor,
    edit,
    ready,
    allowed,
    automatic,
    blockedLabel,
    compatible,
    context,
    overview,
    minimum,
    loading,
    review,
    perform,
    refresh,
  };
}

export type BotsState = ReturnType<typeof useBots>;
export type BotCard = BotsState['overview']['attention'][number];
