import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Stack, Tooltip, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { getTicketFlowOverview } from '../../../services/ticket';
import { ITicketFlowOverview } from '../../../types/ticket';
import WorkflowProcess from '../../Workflow/WorkflowProcess';
import { formatDate } from '../../../utils/dateFormat';

export function formatElapsed(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${Math.floor(minutes / 1440)}天 ${Math.floor(minutes / 60) % 24}小时 ${minutes % 60}分`;
}
export default function FlowOverview({ ticketId, onClose }: { ticketId: string; onClose: () => void }) {
  const [data, setData] = useState<ITicketFlowOverview>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setData(undefined); setError(false);
    getTicketFlowOverview(ticketId).then(res => {
      if (cancelled) return;
      if (res.code === 0) setData(res.data);
      else setError(true);
    }).catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [ticketId, retry]);
  const stateNames: Record<string, string> = { in_draft: '草稿', 'on-going': '处理中', on_going: '处理中', rejected: '已驳回', withdrawn: '已撤回', finished: '已完成', closed: '已关闭', force_closed: '强制关闭' };
  return <Dialog open onClose={onClose} maxWidth="xl" fullWidth aria-labelledby="flow-overview-title" PaperProps={{ sx: { height: '90vh' } }}>
    <DialogTitle id="flow-overview-title" sx={{ pr: 7 }}>查看流程{data?.workflowName ? ` · ${data.workflowName}` : ''}
      <IconButton onClick={onClose} aria-label="关闭流程图" sx={{ position: 'absolute', top: 12, right: 16 }}><CloseIcon /></IconButton>
    </DialogTitle>
    <DialogContent dividers sx={{ p: 0, display: 'flex', flexDirection: 'column' }}>
      {error ? <Alert severity="error" sx={{ m: 3 }} action={<Button onClick={() => setRetry(value => value + 1)}>重试</Button>}>流程信息加载失败，请重试。</Alert>
        : !data ? <Box sx={{ m: 'auto' }}><CircularProgress aria-label="加载流程信息" /></Box>
        : <>
          <Box sx={{ p: 3, borderBottom: '1px solid', borderColor: 'divider', bgcolor: '#f8fafc' }}>
            <Stack direction="row" gap={1.5} alignItems="center" flexWrap="wrap">
              <Typography variant="h6" fontWeight={600}>{data.workflowName}</Typography><Chip size="small" label={data.versionName} variant="outlined" />
              <Chip size="small" color={data.actState === 'finished' ? 'success' : 'primary'} label={stateNames[data.actState] || data.actState} />
              <Typography variant="body2" color="text.secondary">{data.title || '未命名工单'}</Typography>
            </Stack>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2,1fr)', lg: 'repeat(4,1fr)' }, gap: 3, mt: 2.5 }}>
              <Box><Typography variant="caption" color="text.secondary">流程进度（节点估算）</Typography>
                <Typography variant="h5" color="primary" fontWeight={600}>{data.progress}%</Typography>
                <Tooltip title="不同可见节点去重计数；到达结束节点也计入已流经。驳回后的重复处理单独累计，不重复增加百分比。分支流程为估算，完成工单显示100%。"><LinearProgress variant="determinate" value={data.progress} sx={{ mt: 1, height: 5, borderRadius: 3 }} /></Tooltip>
                <Typography variant="caption" color="text.secondary">已流经 {data.completedNodes} / {data.totalNodes} 个可见节点</Typography>
                <Typography variant="caption" display="block" color="text.secondary">累计处理 {data.processingCount || 0} 次 · 重复处理 {data.repeatCount || 0} 次</Typography>
              </Box>
              <Box><Typography variant="caption" color="text.secondary">总耗时{!data.endedAt && data.actState !== 'in_draft' ? '（截至打开时）' : ''}</Typography><Typography sx={{ mt: 1 }}>{formatElapsed(data.elapsedSeconds)}</Typography><Typography variant="caption" color="text.secondary">创建于 {formatDate(data.createdAt)}</Typography></Box>
              <Box><Typography variant="caption" color="text.secondary">当前节点 · 橙色边框高亮</Typography><Typography sx={{ mt: 1 }}>{data.currentNodeNames.join('、') || '暂无活动节点'}</Typography>{data.endedAt && <Typography variant="caption" color="text.secondary">结束于 {formatDate(data.endedAt)}</Typography>}</Box>
              <Box><Typography variant="caption" color="text.secondary">工作流管理员</Typography>
                {data.administrators.length ? data.administrators.map(person => <Tooltip key={person.id} title={`电话：${person.phone || '未填写'}　邮箱：${person.email || '未填写'}`}><Typography variant="body2" sx={{ mt: 0.75 }}>{person.name}{person.alias ? ` (${person.alias})` : ''}</Typography></Tooltip>) : <Typography variant="body2" sx={{ mt: 1 }} color="text.secondary">未配置管理员</Typography>}
              </Box>
            </Box>
          </Box>
          <Box sx={{ flex: 1, minHeight: 360, '& > div': { height: '100% !important' } }}>
            <WorkflowProcess key={data.ticketId} processSchema={data.processSchema} simpleViewMode selectedNodeIds={data.currentNodeIds} />
          </Box>
        </>}
    </DialogContent>
  </Dialog>;
}
