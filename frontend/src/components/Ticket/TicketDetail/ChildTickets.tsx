import { useEffect, useState } from 'react';
import { Accordion, AccordionDetails, AccordionSummary, Alert, Button, Chip, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { Link } from 'react-router-dom';
import apiClient from '../../../services/api';
import { formatDate } from '../../../utils/dateFormat';

const status: Record<string, string> = { pending: '待创建', draft: '待补充提交', waiting: '处理中', failed: '创建失败', finished: '已完成', closed: '已关闭', deleted: '已删除', superseded: '已失效', completed: '已汇合' };
const parentStatus: Record<string, string> = { in_draft: '草稿中', 'on-going': '处理中', on_going: '处理中', rejected: '已驳回', withdrawn: '已撤回', finished: '已完成', closed: '已关闭', force_closed: '强制关闭' };
const statusColor = (state: string): 'error' | 'warning' | 'info' | 'success' | 'default' =>
  state === 'failed' ? 'error' : ['pending', 'draft'].includes(state) ? 'warning' : state === 'waiting' ? 'info' : state === 'finished' ? 'success' : 'default';
export default function ChildTickets({ ticketId, refreshToken }: { ticketId: string; refreshToken?: number }) {
  const [data, setData] = useState<any>(null), [error, setError] = useState(''), [refresh, setRefresh] = useState(0), [busy, setBusy] = useState(false);
  useEffect(() => {
    let cancelled = false;
    apiClient.get(`/api/v1.0/tickets/${ticketId}/child_tasks`).then(response => {
      if (cancelled) return;
      if (response.data.code !== 0) throw Error(response.data.msg);
      setData(response.data.data); setError('');
    }).catch(err => { if (!cancelled) setError(err.response?.data?.msg || err.message); });
    return () => { cancelled = true; };
  }, [ticketId, refreshToken, refresh]);
  const retry = async (id: string) => {
    if (busy) return; setBusy(true);
    try {
      const response = await apiClient.post(`/api/v1.0/tickets/${ticketId}/child_tasks`, { batchId: id });
      if (response.data.code !== 0) throw Error(response.data.msg);
      setRefresh(value => value + 1);
    } catch (err: any) { setError(err.response?.data?.msg || err.message); } finally { setBusy(false); }
  };
  if (!data?.parentId && !data?.batches?.length && !error) return null;
  return <Paper variant="outlined" sx={{ p: 2, my: 2 }}><Stack spacing={1.5}>
    <Stack direction="row" justifyContent="space-between"><Typography fontWeight={600}>父子工单关联</Typography><Button onClick={() => setRefresh(value => value + 1)}>刷新状态</Button></Stack>
    {error && <Alert severity="warning">{error}</Alert>}
    {data?.parentId && <TableContainer><Table size="small" aria-label="关联父工单列表" sx={{ minWidth: 680 }}>
      <TableHead sx={{ bgcolor: 'grey.50' }}><TableRow>{['父工单标题', '工作流名称', '工单状态', '当前节点', '创建时间', '工单编号 SN', '操作'].map(label => <TableCell key={label} sx={{ whiteSpace: 'nowrap' }}>{label}</TableCell>)}</TableRow></TableHead>
      <TableBody><TableRow hover>
        <TableCell>{data.parentInfo?.title || '—'}</TableCell><TableCell>{data.parentInfo?.workflowName || '—'}</TableCell>
        <TableCell><Chip size="small" label={parentStatus[data.parentInfo?.state] || data.parentInfo?.state || '—'} /></TableCell>
        <TableCell>{data.parentInfo?.currentNodes?.join('、') || '—'}</TableCell>
        <TableCell sx={{ whiteSpace: 'nowrap' }}>{data.parentInfo?.createdAt ? formatDate(data.parentInfo.createdAt) : '—'}</TableCell>
        <TableCell title={data.parentId} sx={{ overflowWrap: 'anywhere' }}>{data.parentInfo?.sn || '—'}</TableCell>
        <TableCell sx={{ whiteSpace: 'nowrap' }}><Button component={Link} to={`/ticket/${data.parentId}`}>查看父工单</Button></TableCell>
      </TableRow></TableBody>
    </Table></TableContainer>}
    {data?.batches?.map((batch: any, batchIndex: number) => <Accordion key={batch.id} defaultExpanded={batch.active || batchIndex === 0} disableGutters elevation={0} sx={{ border: '1px solid', borderColor: 'divider', '&:before': { display: 'none' } }}>
      <AccordionSummary expandIcon={<ExpandMore />}><Stack spacing={0.5}>
        <Typography>{batch.nodeName} · {batch.active ? '当前批次' : status[batch.state] || '历史批次'} · 已终结 {batch.tasks.filter((task: any) => ['finished', 'closed', 'deleted'].includes(task.state)).length}/{batch.tasks.length}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>批次：{batch.id}</Typography>
      </Stack></AccordionSummary>
      <AccordionDetails><Stack spacing={1.5}>
      {batch.error && <Alert severity="warning">{batch.error}</Alert>}
      <TableContainer><Table size="small" aria-label="关联子工单列表" sx={{ minWidth: 680 }}>
        <TableHead sx={{ bgcolor: 'grey.50' }}><TableRow>
          {['序号', '子工单标题', '工作流名称', '创建状态', '工单状态', '工单编号 SN', '说明', '操作'].map(label => <TableCell key={label} sx={{ whiteSpace: 'nowrap' }}>{label}</TableCell>)}
        </TableRow></TableHead>
        <TableBody>{batch.tasks.map((task: any, index: number) => <TableRow key={task.key} hover>
          <TableCell>{index + 1}</TableCell><TableCell sx={{ minWidth: 160 }}>{task.title || task.name}<Typography variant="caption" color="text.secondary" display="block">任务：{task.name}</Typography></TableCell>
          <TableCell sx={{ minWidth: 120 }}>{task.workflowName || '—'}</TableCell>
          <TableCell sx={{ whiteSpace: 'nowrap' }}><Chip size="small" color={task.state === 'failed' ? 'error' : task.state === 'pending' ? 'warning' : 'success'}
            label={task.state === 'failed' ? '创建失败' : task.state === 'pending' ? '待创建' : '已创建'} /></TableCell>
          <TableCell sx={{ whiteSpace: 'nowrap' }}>{['pending', 'failed'].includes(task.state) ? '—' : <Chip size="small" color={statusColor(task.state)} label={status[task.state] || task.state} />}</TableCell>
          <TableCell title={task.ticketId} sx={{ maxWidth: 260, overflowWrap: 'anywhere' }}>{task.sn || '—'}</TableCell>
          <TableCell sx={{ minWidth: 160, maxWidth: 360 }}><Typography variant="body2" color={task.error ? 'error' : 'text.secondary'}>{task.error || (task.state === 'draft' ? '等待指定人员补充信息并提交' : '—')}</Typography></TableCell>
          <TableCell sx={{ whiteSpace: 'nowrap' }}>{task.ticketId ? <Button component={Link} to={`/ticket/${task.ticketId}`}>查看子工单</Button> : '—'}</TableCell>
        </TableRow>)}</TableBody>
      </Table></TableContainer>
      {batch.active && data.canRetry && <Button disabled={busy} onClick={() => retry(batch.id)}>重试失败任务／重新检查汇合</Button>}
      </Stack></AccordionDetails>
    </Accordion>)}
  </Stack></Paper>;
}
