import { useState } from 'react';
import { v4 as uuid } from 'uuid';
import { useTranslation } from 'react-i18next';
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  List, ListItem, ListItemText, Stack, Typography } from '@mui/material';
import { getDraftHistory, WorkflowDraft } from '../../../services/workflowDraft';
import { DraftBackup, parseDraft } from '../../../services/workflowDraft';
import { listWorkflowDrafts } from '../../../services/workflowDraft';
import { readBackups } from './useWorkflowDraft';

interface Props {
  context: string;
  onOpen: (draft: WorkflowDraft, revision?: number) => void;
  onLocal: (draft: DraftBackup) => void;
  onExport: () => void;
}
export default function DraftLibrary({ context, onOpen, onLocal, onExport }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<WorkflowDraft[]>([]);
  const [local, setLocal] = useState<DraftBackup[]>([]);
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [fileError, setFileError] = useState(false);
  const [history, setHistory] = useState<{ draft: WorkflowDraft; snapshots: { revision: number; createdAt: string }[] } | null>(null);
  const load = async (nextPage = 1, includeArchived = archived) => {
    setLoading(true); setError(false); setPage(nextPage); setLocal(readBackups(context));
    try { const result = await listWorkflowDrafts({ page: nextPage, includeArchived: includeArchived ? 1 : 0 }); setItems(result.drafts); setTotal(result.total); }
    catch { setError(true); }
    finally { setLoading(false); }
  };
  const showHistory = async (draft: WorkflowDraft) => {
    try { setHistory({ draft, snapshots: await getDraftHistory(draft.id) }); } catch { setError(true); }
  };
  const close = () => { setOpen(false); setHistory(null); };
  return <>
    <Button variant="outlined" onClick={() => { setOpen(true); void load(); }}>{t('workflow.draft.library')}</Button>
    <Dialog open={open} onClose={close} fullWidth maxWidth="md">
      <DialogTitle>{t(history ? 'workflow.draft.history' : 'workflow.draft.library')}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="warning">{t('workflow.draft.listFailed')}</Alert>}
        {fileError && <Alert severity="error">{t('workflow.draft.invalidImport')}</Alert>}
        <Stack direction="row" spacing={1} sx={{ mb: 1 }}>
          <Button onClick={onExport}>{t('workflow.draft.export')}</Button>
          <Button component="label">{t('workflow.draft.import')}
            <input type="file" accept=".json,application/json" hidden onChange={async event => {
              const file = event.target.files?.[0]; event.target.value = '';
              if (!file) return;
              try {
                if (file.size > 2 * 1024 * 1024) throw new Error('File too large');
                const contentJson = await file.text(); parseDraft(contentJson);
                onLocal({ id: uuid(), revision: 0, contentJson, timestamp: Date.now(), archived: true });
                setFileError(false); close();
              } catch { setFileError(true); }
            }} />
          </Button>
        </Stack>
        {history ? <List>{history.snapshots.map(snapshot => <ListItem key={snapshot.revision} divider>
          <ListItemText primary={`v${snapshot.revision}`} secondary={new Date(snapshot.createdAt).toLocaleString()} />
          <Button onClick={() => { onOpen(history.draft, snapshot.revision); close(); }}>{t('workflow.draft.restoreHistory')}</Button>
        </ListItem>)}</List> : <>
          <FormControlLabel control={<Checkbox checked={archived} onChange={event => { setArchived(event.target.checked); void load(1, event.target.checked); }} />} label={t('workflow.draft.includeArchived')} />
          {loading && <Typography>{t('workflow.draft.loading')}</Typography>}
          <List>{items.map(draft => <ListItem key={draft.id} divider>
            <ListItemText primary={draft.title || t('workflow.unnamed')}
              secondary={`${draft.sourceVersion || t('workflow.draft.newWorkflow')} · v${draft.revision} · ${new Date(draft.updatedAt).toLocaleString()}${draft.archived ? ' · ' + t('workflow.draft.archived') : ''}`} />
            <Stack direction="row"><Button onClick={() => void showHistory(draft)}>{t('workflow.draft.history')}</Button>
              <Button onClick={() => { onOpen(draft); close(); }}>{t(draft.archived ? 'workflow.draft.restoreCopy' : 'workflow.draft.continue')}</Button></Stack>
          </ListItem>)}</List>
          {!loading && !items.length && <Typography color="text.secondary">{t('workflow.draft.noDrafts')}</Typography>}
          <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
            <Button disabled={page <= 1 || loading} onClick={() => void load(page - 1)}>{t('workflow.draft.previous')}</Button>
            <Button disabled={page * 30 >= total || loading} onClick={() => void load(page + 1)}>{t('workflow.draft.next')}</Button>
          </Box>
          {!!local.length && <><Typography variant="subtitle2" sx={{ mt: 2 }}>{t('workflow.draft.localBackups')}</Typography>
            <List>{local.map((draft, index) => <ListItem key={`${draft.id}-${index}`} divider>
              <ListItemText primary={new Date(draft.timestamp).toLocaleString()} secondary={`${draft.id.slice(0, 8)} · v${draft.revision}`} />
              <Button onClick={() => { onLocal(draft); close(); }}>{t('workflow.draft.restoreCopy')}</Button>
            </ListItem>)}</List></>}
        </>}
      </DialogContent>
      <DialogActions>{history && <Button onClick={() => setHistory(null)}>{t('workflow.draft.back')}</Button>}
        <Button onClick={close}>{t('common.close', { defaultValue: '关闭' })}</Button></DialogActions>
    </Dialog>
  </>;
}
