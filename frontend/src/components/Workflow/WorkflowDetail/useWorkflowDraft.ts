import { useCallback, useEffect, useRef, useState } from 'react';
import { jwtDecode } from 'jwt-decode';
import { v4 as uuid } from 'uuid';
import { getCookie } from '../../../utils/cookie';
import { IWorkflowFullDefinition } from '../../../types/workflow';
import { archiveWorkflowDraft, DraftBackup, getWorkflowDraft, listWorkflowDrafts, parseDraft, putWorkflowDraft } from '../../../services/workflowDraft';

export function draftScope() {
  const token = getCookie('jwtToken');
  if (!token) return 'workflow-draft-v2:anonymous';
  try {
    const { data } = jwtDecode<any>(token);
    return `workflow-draft-v2:${data.tenant_id || data.tenantId}:${data.email}`;
  } catch { return 'workflow-draft-v2:anonymous'; }
}
export function readBackups(prefix: string): DraftBackup[] {
  const result: DraftBackup[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      if (!key.startsWith(prefix + ':snapshot:')) continue;
      try { const backup = JSON.parse(localStorage.getItem(key)!); parseDraft(backup.contentJson); result.push(backup); } catch { /* Preserve corrupt files for manual recovery. */ }
    }
  } catch { /* Browser storage can be disabled or full. */ }
  return result.sort((a, b) => b.timestamp - a.timestamp);
}

export default function useWorkflowDraft(data: IWorkflowFullDefinition, setData: (value: IWorkflowFullDefinition) => void,
  ready: boolean, workflowId: string, sourceVersion: string, requestedId: string | null, requestedRevision?: number) {
  const scope = draftScope();
  const context = `${scope}:${workflowId}:${sourceVersion}`;
  const session = useRef(uuid());
  const current = useRef(data); current.current = data;
  const meta = useRef({ id: uuid(), revision: 0 });
  const acknowledged = useRef('');
  const baseline = useRef('');
  const active = useRef(false);
  const stopped = useRef(false);
  const blocked = useRef(false);
  const mounted = useRef(true);
  const pending = useRef<Promise<boolean> | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [recovery, setRecovery] = useState<DraftBackup | null>(null);
  const [status, setStatus] = useState('loading');
  const [savedAt, setSavedAt] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const [generation, setGeneration] = useState(0);

  const backup = useCallback(() => {
    if (!active.current || stopped.current) return;
    const contentJson = JSON.stringify(current.current);
    if (contentJson === baseline.current && !meta.current.revision) return;
    try {
      localStorage.setItem(`${context}:snapshot:${meta.current.id}:${session.current}`, JSON.stringify({
        ...meta.current, contentJson, ackContent: acknowledged.current, timestamp: Date.now()
      }));
      if (mounted.current) setStorageError(false);
    } catch { if (mounted.current) setStorageError(true); }
  }, [context]);

  useEffect(() => {
    mounted.current = true;
    return () => { backup(); mounted.current = false; active.current = false; };
  }, [backup]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const initialize = async () => {
      baseline.current = JSON.stringify(current.current);
      acknowledged.current = baseline.current;
      const backups = readBackups(context);
      const local = backups.find(item => !item.archived && (!requestedId || item.id === requestedId));
      let remote: DraftBackup | undefined;
      let failed = false;
      try {
        const id = requestedId || (await listWorkflowDrafts({ sourceWorkflowId: workflowId, sourceVersion })).drafts[0]?.id || local?.id;
        if (id) {
          const result = await getWorkflowDraft(id, requestedRevision);
          const canonicalContent = JSON.stringify(parseDraft(result.contentJson!));
          remote = { id: result.id, revision: result.revision, contentJson: canonicalContent, ackContent: result.snapshotRevision ? '' : canonicalContent,
            timestamp: Date.parse(result.updatedAt), archived: result.archived };
        }
      } catch { failed = true; }
      if (cancelled) return;
      let candidate = requestedRevision ? remote : local && (!remote || local.timestamp > remote.timestamp) ? local : remote;
      if (remote?.archived && !requestedId) {
        candidate = local && local.contentJson !== local.ackContent ? { ...local, archived: true } : undefined;
      }
      // Legacy drafts are offered for explicit recovery, never deleted or silently assigned to an account.
      if (!candidate && !requestedId && !backups.length) {
        try {
          const oldKey = workflowId === '00000000-0000-0000-0000-000000000000' ? 'workflow_draft' : 'workflow_exist_draft';
          const legacy = JSON.parse(localStorage.getItem(oldKey) || 'null');
          if (legacy?.data && (oldKey === 'workflow_draft' || legacy.data.basicInfo?.id === workflowId)) {
            candidate = { id: uuid(), revision: 0, contentJson: JSON.stringify(legacy.data), timestamp: legacy.timestamp || Date.now() };
            parseDraft(candidate.contentJson);
          }
        } catch { /* Leave legacy backup intact. */ }
      }
      if (candidate && (requestedId || candidate.contentJson !== baseline.current)) {
        setRecovery(candidate);
        setStatus('recovery');
      } else {
        if (candidate && !candidate.archived) { meta.current = { id: candidate.id, revision: candidate.revision }; acknowledged.current = candidate.ackContent || ''; }
        active.current = true;
        setHydrated(true);
        setStatus(failed ? 'offline' : 'idle');
      }
    };
    initialize();
    return () => { cancelled = true; };
  }, [ready, context, requestedId, requestedRevision, workflowId, sourceVersion]);

  const recover = useCallback(async (item: DraftBackup | null) => {
    if (pending.current) await pending.current;
    backup();
    if (item) {
      const value = parseDraft(item.contentJson);
      meta.current = { id: item.archived ? uuid() : item.id, revision: item.archived ? 0 : item.revision };
      acknowledged.current = item.archived ? '' : (item.ackContent || '');
      current.current = value;
      setData(value);
    } else {
      meta.current = { id: uuid(), revision: 0 };
      acknowledged.current = baseline.current;
    }
    stopped.current = false; blocked.current = false; active.current = true;
    setRecovery(null); setHydrated(true); setGeneration(value => value + 1);
    const synchronized = !!item && !item.archived && item.revision > 0 && item.ackContent === item.contentJson;
    setStatus(synchronized ? 'saved' : 'local');
    if (synchronized) setSavedAt(new Date(item!.timestamp).toISOString());
    setEpoch(value => value + 1);
    backup();
  }, [setData, backup]);

  const save = useCallback(async function persist(copy = false): Promise<boolean> {
    if (!active.current || stopped.current) return false;
    if (pending.current) { const ok = await pending.current; return ok ? persist(copy) : false; }
    if (copy) { meta.current = { id: uuid(), revision: 0 }; acknowledged.current = ''; blocked.current = false; }
    if (blocked.current) return false;
    const content = JSON.stringify(current.current);
    if (content === acknowledged.current && meta.current.revision > 0) {
      if (mounted.current) setStatus('saved');
      return true;
    }
    backup();
    if (mounted.current) setStatus('saving');
    const operation = (async () => {
      try {
        const result = await putWorkflowDraft(meta.current.id, meta.current.revision, content, workflowId, sourceVersion);
        meta.current = { id: result.id, revision: result.revision };
        acknowledged.current = content;
        backup();
        if (mounted.current) { setSavedAt(result.updatedAt); setStatus(JSON.stringify(current.current) === content ? 'saved' : 'local'); }
        return true;
      } catch (error: any) {
        if (error.response?.status === 409) blocked.current = true;
        if (mounted.current) setStatus(blocked.current ? 'conflict' : 'offline');
        backup();
        return false;
      } finally {
        pending.current = null;
        if (mounted.current) setEpoch(value => value + 1);
      }
    })();
    pending.current = operation;
    return operation;
  }, [backup, workflowId, sourceVersion]);

  useEffect(() => {
    if (!hydrated || !active.current || stopped.current) return;
    backup();
    if (JSON.stringify(data) === acknowledged.current || blocked.current) return;
    setStatus(value => value === 'offline' ? value : 'local');
    const timer = setTimeout(() => { void save(); }, 5000);
    return () => clearTimeout(timer);
  }, [data, hydrated, backup, save, epoch]);

  useEffect(() => {
    const interval = setInterval(() => {
      if (active.current && !stopped.current && JSON.stringify(current.current) !== acknowledged.current) void save();
    }, 30000);
    const online = () => { if (active.current && !stopped.current) void save(); };
    const leave = (event: BeforeUnloadEvent) => {
      backup();
      if (active.current && !stopped.current && JSON.stringify(current.current) !== acknowledged.current) {
        event.preventDefault(); event.returnValue = '';
      }
    };
    window.addEventListener('online', online);
    window.addEventListener('pagehide', backup);
    window.addEventListener('beforeunload', leave);
    return () => { clearInterval(interval); window.removeEventListener('online', online); window.removeEventListener('pagehide', backup); window.removeEventListener('beforeunload', leave); };
  }, [backup, save]);

  const archive = useCallback(async () => {
    if (pending.current) await pending.current;
    stopped.current = true;
    try {
      if (meta.current.revision) await archiveWorkflowDraft(meta.current.id, meta.current.revision);
      // Keep the local snapshot for historical recovery, but do not offer it as active.
      const key = `${context}:snapshot:${meta.current.id}:${session.current}`;
      const local = JSON.parse(localStorage.getItem(key) || 'null');
      if (local) localStorage.setItem(key, JSON.stringify({ ...local, archived: true }));
    } catch { if (mounted.current) setStatus('archiveFailed'); }
  }, [context]);

  const exportBackup = useCallback(() => {
    const blob = new Blob([JSON.stringify(current.current, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `workflow-draft-${meta.current.id}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  return { status, savedAt, storageError, hydrated, recovery, recover, save, archive, backup, exportBackup, context, generation };
}
