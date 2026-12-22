import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import apiClient from '../../../services/api';

const labels: Record<string, string> = { met: '达标', on_track: '正常计时', risk: '即将超时', overdue: '已超时', held: '挂起中', abnormal: '异常结束', unanswered: '未记录有效响应', calendar_unavailable: '日历无可用时段', data_incomplete: '计时明细不完整' };
const hours = (seconds: number) => `${(seconds/3600).toFixed(2)} 小时`;
const when = (value: string) => value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '—';

export default function SLAPanel({ ticketId, refreshToken, onChanged }: { ticketId: string; refreshToken?: any; onChanged?: () => void }) {
  const [data, setData] = useState<any>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [action, setAction] = useState<any>(null);
  const [reason, setReason] = useState(''), [scope, setScope] = useState('branch'), [note, setNote] = useState(''), [expected, setExpected] = useState('');
  const load = useCallback(async () => {
    try { const response = await apiClient.get(`/api/v1.0/tickets/${ticketId}/sla`);
      if (response.data.code !== 0) throw Error(response.data.msg);
      setData(response.data.data); setError('');
    } catch (err: any) { setError(err.message || 'SLA状态加载失败'); }
  }, [ticketId]);
  useEffect(() => { load(); }, [load, refreshToken]);
  const post = async (payload: any) => {
    setBusy(true); setError('');
    try { const response = await apiClient.post(`/api/v1.0/tickets/${ticketId}/sla`, payload);
      if (response.data.code !== 0) throw Error(response.data.msg);
      setAction(null); await load(); onChanged?.();
    } catch (err: any) { setError(err.message || '操作失败'); }
    finally { setBusy(false); }
  };
  return <Paper variant="outlined" sx={{ p: 2, mb: 2 }}><Stack spacing={1.5}>
    <Stack direction="row" gap={1} alignItems="center"><Typography variant="subtitle1" fontWeight={600} sx={{ flex: 1 }}>SLA服务时效</Typography><Button size="small" onClick={load}>刷新SLA</Button></Stack>
    {error && <Alert severity="warning">{error}</Alert>}
    {data && <>
      {data.error && <Alert severity="warning">{data.error}</Alert>}
      {data.binding !== 'bound' ? <Alert severity={['conflict', 'configuration_error'].includes(data.binding) ? 'warning' : 'info'}>{data.message}</Alert> : <>
        <Typography variant="body2">服务目录：{data.service.name} · v{data.service.revision}　服务方案：{data.service.policy.name}　提交：{when(data.acceptedAt)}</Typography>
        <Typography variant="caption" color="text.secondary">后台定期计算，截至：{when(data.calculatedAt)}。挂起区间不计入有效停留和服务耗时；整单与阶段指标按目录服务日历计算。</Typography>
        <Box sx={{ overflowX: 'auto' }}><Table size="small"><TableHead><TableRow>{['指标', '目标', '已用服务时间', '剩余', '截止时间', '状态'].map(name => <TableCell key={name}>{name}</TableCell>)}</TableRow></TableHead><TableBody>
          {data.metrics.map((metric: any) => <TableRow key={metric.id}><TableCell>{metric.name}</TableCell><TableCell>{hours(metric.targetSeconds)}</TableCell><TableCell>{hours(metric.consumedSeconds)}</TableCell><TableCell>{hours(metric.remainingSeconds)}</TableCell><TableCell>{when(metric.dueAt)}</TableCell><TableCell><Chip size="small" color={metric.state === 'overdue' ? 'error' : metric.state === 'risk' ? 'warning' : metric.state === 'met' ? 'success' : 'default'} label={labels[metric.state] || metric.state} /></TableCell></TableRow>)}
          {!data.metrics.length && <TableRow><TableCell colSpan={6}>等待后台计算指标。</TableCell></TableRow>}
        </TableBody></Table></Box>
      </>}
      {!!data.actions.length && <Stack direction="row" gap={1} flexWrap="wrap">{data.actions.map((item: any) => <Button key={item.visitId} disabled={busy} variant="outlined" onClick={() => {
        if (item.held) { post({ operation: 'resume', visitId: item.visitId }); return; }
        setAction(item); setReason(''); setScope('branch'); setNote(''); setExpected('');
      }}>{item.held ? '恢复处理' : '挂起'} · {item.nodeName}</Button>)}</Stack>}
      {data.holds.filter((hold: any) => !hold.endedAt).map((hold: any) => <Alert key={hold.id} severity="warning">{hold.nodeName || '节点'}正在挂起：{hold.reason}；{hold.scope === 'ticket' ? '整单SLA停止累计' : '仅当前节点停止累计，其他并行分支继续计时'}；开始于 {when(hold.startedAt)}{hold.expectedResumeAt ? `，预计恢复 ${when(hold.expectedResumeAt)}` : ''}</Alert>)}
    </>}
  </Stack><Dialog open={!!action} onClose={() => !busy && setAction(null)} maxWidth="sm" fullWidth><DialogTitle>挂起 · {action?.nodeName}</DialogTitle><DialogContent dividers><Stack spacing={2}>
    <TextField select label="挂起原因" value={reason} onChange={event => setReason(event.target.value)}>{(data?.service?.pauseReasons || []).map((item: string) => <MenuItem key={item} value={item}>{item}</MenuItem>)}</TextField>
    <TextField select label="挂起范围" value={scope} onChange={event => setScope(event.target.value)}><MenuItem value="branch">仅当前节点</MenuItem>{action?.allowWholeHold && <MenuItem value="ticket">整单（节点允许）</MenuItem>}</TextField>
    <TextField label="说明" multiline minRows={2} value={note} inputProps={{ maxLength: 1000 }} onChange={event => setNote(event.target.value)} />
    <TextField label="预计恢复时间（可选，不会自动恢复）" type="datetime-local" InputLabelProps={{ shrink: true }} value={expected} onChange={event => setExpected(event.target.value)} />
    <Alert severity="info">挂起后需先恢复处理才能继续流转；原始时间仍保留，统计时扣除挂起区间。</Alert>
    {error && <Alert severity="error">{error}</Alert>}
  </Stack></DialogContent><DialogActions><Button disabled={busy} onClick={() => setAction(null)}>取消</Button><Button disabled={busy || !reason} variant="contained" onClick={() => post({ operation: 'suspend', visitId: action.visitId, reason, scope, note, expectedResumeAt: expected ? new Date(expected).toISOString() : undefined })}>确认挂起</Button></DialogActions></Dialog></Paper>;
}
