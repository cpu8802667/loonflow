import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, LinearProgress, Stack, Typography } from '@mui/material';
import apiClient from '../../../../services/api';

const labels: Record<string, string> = { pending: '待创建', failed: '创建失败', draft: '待补充提交', waiting: '处理中', finished: '已完成', closed: '已关闭', deleted: '已删除' };
export default function ChildNodeProgress({ ticketId, nodeId }: { ticketId: string; nodeId: string }) {
  const [data, setData] = useState<any>(null), [error, setError] = useState(''), [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let cancelled = false; setData(null); setError('');
    apiClient.get(`/api/v1.0/tickets/${ticketId}/child_tasks`).then(response => {
      if (response.data.code !== 0) throw Error(response.data.msg);
      if (!cancelled) setData(response.data.data);
    }).catch(() => { if (!cancelled) setError('子工单进度加载失败，请重试'); });
    return () => { cancelled = true; };
  }, [ticketId, nodeId, refresh]);
  if (error) return <Alert severity="warning" action={<Button onClick={() => setRefresh(value => value + 1)}>重试</Button>}>{error}</Alert>;
  if (!data) return <CircularProgress size={24} aria-label="加载子工单进度" />;
  const batch = data.batches.find((item: any) => item.nodeId === nodeId && item.active) || data.batches.find((item: any) => item.nodeId === nodeId);
  if (!batch) return <Typography color="text.secondary">尚未生成子工单批次，进入此节点后将自动创建。</Typography>;
  const done = batch.tasks.filter((task: any) => ['finished', 'closed', 'deleted'].includes(task.state)).length;
  return <Stack spacing={2}>
    <Box><Typography fontWeight={600}>{batch.active ? '当前批次' : '历史批次'} · 已终结 {done}/{batch.tasks.length}</Typography>
      <LinearProgress variant="determinate" value={batch.tasks.length ? done / batch.tasks.length * 100 : 0} sx={{ mt: 1, height: 6, borderRadius: 1 }} />
      <Typography variant="caption" color="text.secondary">本批次子工单全部终结后，父工单自动继续流转。</Typography></Box>
    {batch.tasks.map((task: any) => <Box key={task.key} sx={{ p: 2, bgcolor: 'action.hover', borderRadius: 1 }}>
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap"><Typography fontWeight={600}>{task.title || task.name}</Typography><Chip size="small" label={labels[task.state] || task.state} /></Stack>
      <Typography variant="body2" color="text.secondary">{task.workflowName || task.name}{task.currentNodes?.length ? ` · ${task.currentNodes.join('、')}` : ''}</Typography>
      {task.error && <Typography variant="body2" color="error">{task.error}</Typography>}
      {['draft', 'waiting'].includes(task.state) && <Box sx={{ mt: 1 }}>
        <Typography variant="body2">{task.state === 'draft' ? '待补充提交人员' : '未处理人员'}（{task.pendingCount || 0} 人）</Typography>
        {task.pendingPeople?.map((person: any, index: number) => <Box key={index} sx={{ mt: 1, overflowWrap: 'anywhere' }}>
          <Typography variant="body2">{person.name}{person.alias ? `（${person.alias}）` : ''}</Typography>
          <Typography variant="caption" color="text.secondary">电话：{person.phone || '未填写'} · 邮箱：{person.email || '未填写'}</Typography>
        </Box>)}
        {task.pendingCount > 3 && <Typography variant="caption" color="text.secondary">共 {task.pendingCount} 人，仅展示前三位。</Typography>}
        {!task.pendingCount && <Typography variant="body2" color="text.secondary">{task.ticketId ? '当前由系统处理或尚未分配人员' : '无此子工单查看权限，人员信息不展示'}</Typography>}
      </Box>}
    </Box>)}
    <Button onClick={() => setRefresh(value => value + 1)}>刷新子工单进度</Button>
  </Stack>;
}
