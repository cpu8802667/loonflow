import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import apiClient from '../../services/api';
import { formatDate } from '../../utils/dateFormat';

export default function TicketCategories() {
  const [rows, setRows] = useState<any[]>([]), [total, setTotal] = useState(0), [page, setPage] = useState(0), [search, setSearch] = useState(''), [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState<any>(null), [deleting, setDeleting] = useState<any>(null), [name, setName] = useState(''), [prefix, setPrefix] = useState(''), [description, setDescription] = useState('');
  const [error, setError] = useState(''), [dialogError, setDialogError] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(false);
  const guard = useRef(false);
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      apiClient.get('/api/v1.0/workflows/ticket_categories', { params: { search, page: page + 1, perPage: 20 } }).then(response => {
        if (response.data.code !== 0) throw Error(response.data.msg);
        if (!cancelled) { setRows(response.data.data.categories); setTotal(response.data.data.total); setError(''); }
      }).catch(err => { if (!cancelled) setError(err.message || '加载失败'); }).finally(() => { if (!cancelled) setLoading(false); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [search, page, refresh]);
  const open = (row: any) => { setEditing(row); setName(row.name || ''); setPrefix(row.prefix || ''); setDescription(row.description || ''); setDialogError(''); };
  const mutate = async (remove = false) => {
    if (guard.current) return;
    if (!remove && (!name.trim() || !/^[A-Za-z0-9_-]{1,20}$/.test(prefix))) { setDialogError('请填写类型名称及有效前缀（1～20个字母、数字、下划线或短横线）'); return; }
    guard.current = true; setBusy(true); setDialogError('');
    try {
      const path = '/api/v1.0/workflows/ticket_categories';
      const response = remove ? await apiClient.delete(`${path}/${deleting.id}`) : editing.id
        ? await apiClient.patch(`${path}/${editing.id}`, { name: name.trim(), prefix, description }) : await apiClient.post(path, { name: name.trim(), prefix, description });
      if (response.data.code !== 0) throw Error(response.data.msg);
      setEditing(null); setDeleting(null); setPage(0); setSearch(''); setRefresh(value => value + 1);
    } catch (err: any) { setDialogError(err.response?.data?.msg || err.message || '操作失败'); }
    finally { guard.current = false; setBusy(false); }
  };
  return <Paper sx={{ p: { xs: 2, md: 3 } }}><Stack spacing={2}>
    <Stack direction="row" justifyContent="space-between"><Typography variant="h5">工单类型管理</Typography><Button component={Link} to="/workflow">返回工作流列表</Button></Stack>
    <Typography color="text.secondary">先定义服务单、事件单等工单类型，工作流选择所属类型后，统一使用该类型的SN前缀。</Typography>
    {error && <Alert severity="error">{error}</Alert>}
    <Stack direction="row" spacing={2}><TextField size="small" label="搜索名称或前缀" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} /><Button variant="contained" onClick={() => open({})}>新建类型</Button></Stack>
    <TableContainer><Table size="small" aria-label="工单类型列表" sx={{ minWidth: 720 }}><TableHead><TableRow>{['类型名称', 'SN前缀', '关联工作流数', '创建人', '创建时间', '操作'].map(label => <TableCell key={label}>{label}</TableCell>)}</TableRow></TableHead>
      <TableBody>{rows.map(row => <TableRow key={row.id} hover>
        <TableCell>{row.name}{row.isDefault && <Chip size="small" label="默认" color="primary" variant="outlined" sx={{ ml: 1 }} />}{row.description && <Typography variant="caption" display="block" color="text.secondary">{row.description}</Typography>}</TableCell>
        <TableCell sx={{ fontFamily: 'monospace' }}>{row.prefix}</TableCell><TableCell>{row.workflowCount}</TableCell>
        <TableCell>{row.creatorInfo?.alias || row.creatorInfo?.name || '系统'}</TableCell><TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(row.createdAt)}</TableCell>
        <TableCell sx={{ whiteSpace: 'nowrap' }}><Button onClick={() => open(row)}>编辑</Button><Button color="error" disabled={row.isDefault || !!row.workflowCount} onClick={() => { setDeleting(row); setDialogError(''); }}>删除</Button></TableCell>
      </TableRow>)}{!rows.length && <TableRow><TableCell colSpan={6} align="center">{loading ? '加载中…' : '暂无工单类型'}</TableCell></TableRow>}</TableBody>
    </Table></TableContainer>
    <TablePagination component="div" count={total} page={page} rowsPerPage={20} rowsPerPageOptions={[20]} onPageChange={(_, value) => setPage(value)} labelDisplayedRows={({ from, to, count }) => `${from}–${to} / ${count}`} />
    <Typography variant="caption" color="text.secondary">未选择类型时自动使用默认类型，初始为“服务单（SR-）”。默认类型不可删除，可修改名称和前缀；关联工作流数包含历史版本。</Typography>
    <Dialog open={!!editing} onClose={() => { if (!busy) setEditing(null); }} fullWidth maxWidth="sm"><DialogTitle>{editing?.id ? '编辑工单类型' : '新建工单类型'}</DialogTitle>
      <DialogContent dividers><Stack spacing={2}>
        {dialogError && <Alert severity="error">{dialogError}</Alert>}
        <TextField label="类型名称" value={name} onChange={event => setName(event.target.value)} inputProps={{ maxLength: 50 }} disabled={busy} placeholder="如：服务单" />
        <TextField label="SN前缀" value={prefix} onChange={event => setPrefix(event.target.value)} inputProps={{ maxLength: 20 }} disabled={busy} placeholder="如：SR-、SR_" helperText={`格式示例：${prefix || 'SR-'}${new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '')}0001`} />
        <TextField label="说明" value={description} onChange={event => setDescription(event.target.value)} inputProps={{ maxLength: 200 }} multiline rows={2} disabled={busy} />
        {editing?.id && <Alert severity="info">修改前缀将用于所有关联工作流后续新建的工单，已有工单SN保持不变。</Alert>}
      </Stack></DialogContent><DialogActions><Button disabled={busy} onClick={() => setEditing(null)}>取消</Button><Button disabled={busy} variant="contained" onClick={() => mutate()}>保存</Button></DialogActions>
    </Dialog>
    <Dialog open={!!deleting} onClose={() => { if (!busy) setDeleting(null); }}><DialogTitle>删除工单类型？</DialogTitle><DialogContent>{dialogError && <Alert severity="error">{dialogError}</Alert>}确认删除“{deleting?.name}”？已关联工作流的类型不能删除。</DialogContent><DialogActions><Button disabled={busy} onClick={() => setDeleting(null)}>取消</Button><Button disabled={busy} color="error" onClick={() => mutate(true)}>确认删除</Button></DialogActions></Dialog>
  </Stack></Paper>;
}
