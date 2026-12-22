import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, Table, TableBody, TableCell, TableHead, TablePagination, TableRow, TextField, Typography } from '@mui/material';
import apiClient from '../../../services/api';

export type FillField = { key: string; name: string; value: any };
export default function HistoryAutofill({ workflowId, versionId, onApply }: {
  workflowId: string; versionId: string; onApply: (fields: FillField[], overwrite: boolean) => void;
}) {
  const [open, setOpen] = useState(false), [keyword, setKeyword] = useState(''), [search, setSearch] = useState(''), [page, setPage] = useState(0);
  const [items, setItems] = useState<any[]>([]), [total, setTotal] = useState(0), [loading, setLoading] = useState(false), [error, setError] = useState('');
  const [preview, setPreview] = useState<any>(null), [overwrite, setOverwrite] = useState(false);
  const request = useRef(0);
  useEffect(() => {
    if (!open) return;
    const requests = request;
    let cancelled = false; setLoading(true); setError(''); setPreview(null);
    apiClient.get('/api/v1.0/tickets/autofill', { params: { workflowId, versionId, keyword: search, page: page + 1 } }).then(response => {
      if (response.data.code !== 0) throw Error(response.data.msg);
      if (!cancelled) { setItems(response.data.data.items); setTotal(response.data.data.total); }
    }).catch(err => { if (!cancelled) { setItems([]); setError(err.message || '历史工单加载失败'); } }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; requests.current++; };
  }, [open, workflowId, versionId, search, page]);
  const choose = async (id: string) => {
    const sequence = ++request.current; setLoading(true); setError(''); setPreview(null);
    try {
      const response = await apiClient.get('/api/v1.0/tickets/autofill', { params: { workflowId, versionId, sourceId: id } });
      if (sequence !== request.current) return;
      if (response.data.code !== 0) throw Error(response.data.msg);
      setPreview(response.data.data);
    } catch (err: any) { if (sequence === request.current) setError(err.message || '读取历史字段失败'); }
    finally { if (sequence === request.current) setLoading(false); }
  };
  return <>
    <Button variant="outlined" size="small" onClick={() => { setOpen(true); setOverwrite(false); }}>一键代填</Button>
    <Dialog open={open} onClose={() => { request.current++; setOpen(false); }} maxWidth="md" fullWidth>
      <DialogTitle>从历史工单一键代填</DialogTitle>
      <DialogContent dividers><Stack spacing={2}>
        <Alert severity="info">仅显示您有权查看、同工作流同版本且正常办结的工单。敏感字段、附件、图片、富文本和复杂字段不复制。代填后请核对，再保存或提交。</Alert>
        <Stack direction="row" spacing={1}><TextField fullWidth size="small" label="历史工单标题 / SN" value={keyword} onChange={event => setKeyword(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { setSearch(keyword); setPage(0); } }} /><Button onClick={() => { setSearch(keyword); setPage(0); }}>查询</Button></Stack>
        {error && <Alert severity="error">{error}</Alert>}
        {loading && <CircularProgress size={24} aria-label="加载历史工单" />}
        <Box sx={{ overflowX: 'auto' }}><Table size="small"><TableHead><TableRow><TableCell>工单编号 SN</TableCell><TableCell>标题</TableCell><TableCell>创建时间</TableCell><TableCell>操作</TableCell></TableRow></TableHead><TableBody>
          {items.map(item => <TableRow key={item.id} selected={preview?.source?.id === item.id}><TableCell>{item.sn}</TableCell><TableCell>{item.title}</TableCell><TableCell>{item.createdAt?.replace('T', ' ').slice(0, 19)}</TableCell><TableCell><Button disabled={loading} onClick={() => choose(item.id)}>选择</Button></TableCell></TableRow>)}
          {!loading && !items.length && <TableRow><TableCell colSpan={4}>暂无符合条件的历史工单</TableCell></TableRow>}
        </TableBody></Table></Box>
        <TablePagination component="div" count={total} page={page} rowsPerPage={10} rowsPerPageOptions={[10]} onPageChange={(_, next) => setPage(next)} labelDisplayedRows={({ from, to, count }) => `${from}–${to}，共 ${count} 条`} />
        {preview && <Alert severity={preview.fields.length ? 'success' : 'warning'}>
          已选择：{preview.source.sn} · {preview.source.title}<br />可代填字段：{preview.fields.map((field: FillField) => field.name).join('、') || '无'}
          {!!preview.skipped.length && <Typography variant="body2">需手动填写：{preview.skipped.join('、')}</Typography>}
        </Alert>}
        <FormControlLabel control={<Checkbox checked={overwrite} onChange={event => setOverwrite(event.target.checked)} />} label="覆盖当前已填写内容（默认只补充空白字段）" />
      </Stack></DialogContent>
      <DialogActions><Button onClick={() => { request.current++; setOpen(false); }}>取消</Button><Button variant="contained" disabled={loading || !preview?.fields?.length} onClick={() => { onApply(preview.fields, overwrite); request.current++; setOpen(false); }}>填入表单</Button></DialogActions>
    </Dialog>
  </>;
}
