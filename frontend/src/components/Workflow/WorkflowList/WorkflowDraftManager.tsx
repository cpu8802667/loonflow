import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Table, TableBody, TableCell, TableHead, TableRow, TablePagination } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import apiClient from '../../../services/api';
import { formatDate } from '../../../utils/dateFormat';

export default function WorkflowDraftManager({ workflowId, draftId, onClose }: { workflowId: string; draftId?: string; onClose: () => void }) {
  const [rows, setRows] = useState<any[]>([]), [page, setPage] = useState(0), [total, setTotal] = useState(0), [refresh, setRefresh] = useState(0);
  const [error, setError] = useState(''), [remove, setRemove] = useState<any>(null), [busy, setBusy] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setBusy(true);
    apiClient.get('/api/v1.0/workflows/drafts', { params: { sourceWorkflowId: workflowId, draftId, page: page + 1 } }).then(response => {
      if (cancelled) return;
      if (response.data.code !== 0) throw Error(response.data.msg);
      const drafts = response.data.data.drafts || [];
      setRows(draftId ? drafts.filter((row: any) => row.id === draftId) : drafts);
      setTotal(response.data.data.total); setError('');
      if (!drafts.length && page > 0) setPage(p => p - 1);
    }).catch(err => { if (!cancelled) setError(err.message || '加载失败'); }).finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [workflowId, draftId, page, refresh]);
  const deleteDraft = async () => {
    if (!remove || busy) return;
    setBusy(true);
    try {
      const response = await apiClient.delete(`/api/v1.0/workflows/drafts/${remove.id}`, { data: { revision: remove.revision } });
      if (response.data.code !== 0) throw Error(response.data.msg);
      setRemove(null); setRefresh(n => n + 1);
    } catch (err: any) { setError(err.response?.data?.msg || err.message || '删除失败'); } finally { setBusy(false); }
  };
  return <><Dialog open fullWidth maxWidth="md" onClose={busy ? undefined : onClose}><DialogTitle>我的工作流草稿</DialogTitle><DialogContent>
    {error && <Alert severity="error">{error}</Alert>}
    <Table><TableHead><TableRow><TableCell>名称</TableCell><TableCell>基于版本</TableCell><TableCell>更新时间</TableCell><TableCell>操作</TableCell></TableRow></TableHead><TableBody>
      {rows.map(row => <TableRow key={row.id}><TableCell>{row.title || '未命名工作流'}</TableCell><TableCell>{row.sourceVersion || '未发布'}</TableCell><TableCell>{formatDate(row.updatedAt)}</TableCell><TableCell><Stack direction="row">
        <Button component={Link} to={`/workflow/${row.sourceWorkflowId || '00000000-0000-0000-0000-000000000000'}?${new URLSearchParams({ draft_id: row.id, ...(row.sourceVersion ? { version_name: row.sourceVersion } : {}) })}`}>继续编辑</Button>
        <Button color="error" disabled={busy} onClick={() => setRemove(row)}>删除</Button></Stack></TableCell></TableRow>)}
      {!rows.length && <TableRow><TableCell colSpan={4}>{busy ? '加载中…' : '暂无草稿'}</TableCell></TableRow>}
    </TableBody></Table>
    <TablePagination component="div" count={total} page={page} rowsPerPage={30} rowsPerPageOptions={[30]} onPageChange={(_, page) => setPage(page)} />
  </DialogContent><DialogActions><Button onClick={onClose} disabled={busy}>关闭</Button></DialogActions></Dialog>
  <Dialog open={!!remove} onClose={busy ? undefined : () => setRemove(null)}><DialogTitle>确认删除草稿？</DialogTitle><DialogContent>删除“{remove?.title || '未命名工作流'}”及其编辑入口，不影响已发布版本和已有工单。</DialogContent><DialogActions><Button disabled={busy} onClick={() => setRemove(null)}>取消</Button><Button color="error" disabled={busy} onClick={deleteDraft}>确认删除</Button></DialogActions></Dialog></>;
}
