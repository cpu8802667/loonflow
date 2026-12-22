import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, LinearProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import apiClient from '../services/api';
const names: Record<string, string> = { pending: '当前待办', risk: '即将超时', overdue: '已经超时', held: '挂起工单', missing: '未配标准', abnormal: '数据异常', stage: '阶段明细' };
const states: Record<string, string> = { met: '达标', overdue: '已超时', on_track: '正常', risk: '即将超时', held: '挂起', abnormal: '异常结束', data_incomplete: '数据不全', unanswered: '未响应', calendar_unavailable: '日历异常' };
const when = (v?: string) => v ? new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '—';
export default function SLADashboard() {
  const [data, setData] = useState<any>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false);
  const [scope, setScope] = useState('personal'), [days, setDays] = useState(30), [department, setDepartment] = useState('');
  const [kind, setKind] = useState('overdue'), [page, setPage] = useState(1), [category, setCategory] = useState('');
  const navigate = useNavigate();
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const res = await apiClient.get('/api/v1.0/tickets/sla_dashboard', { params: { scope, days, department, kind, page, category }, signal });
      if (signal?.aborted) return;
      if (res.data.code !== 0) throw Error(res.data.msg);
      setData(res.data.data); setError('');
    } catch (e: any) { if (!signal?.aborted) { setData(null); setError(e.message || '看板加载失败'); } }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [scope, days, department, kind, page, category]);
  useEffect(() => {
    const controller = new AbortController(); load(controller.signal);
    const timer = window.setInterval(() => load(controller.signal), 60000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [load]);
  const choose = (value: string) => { setKind(value); setCategory(''); setPage(1); };
  const counts = data?.counts;
  return <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 }, mb: 3 }}><Stack spacing={2}>
    <Stack direction="row" gap={2} alignItems="center" flexWrap="wrap"><Typography variant="h6" sx={{ flex: 1 }}>服务看板</Typography>
      <TextField select size="small" label="查看范围" value={scope} onChange={e => { setScope(e.target.value); setDepartment(''); setPage(1); }}><MenuItem value="personal">我的工单</MenuItem>{data?.departmentAvailable && <MenuItem value="department">部门工单</MenuItem>}</TextField>
      {scope === 'department' && <TextField select size="small" label="负责部门" value={department} onChange={e => { setDepartment(e.target.value); setPage(1); }}><MenuItem value="">全部可见部门</MenuItem>{data?.departments.map((d: any) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}</TextField>}
      <TextField select size="small" label="办结范围" value={days} onChange={e => { setDays(Number(e.target.value)); setPage(1); }}>{[7,30,90].map(n => <MenuItem key={n} value={n}>近{n}天</MenuItem>)}</TextField>
      {data?.analysisAvailable && <Button onClick={() => navigate('/service/analysis')}>服务分析</Button>}<Button onClick={() => load()} disabled={loading}>刷新数据</Button>
    </Stack>
    {loading && <LinearProgress />}{error && <Alert severity="warning">{error}，可点击刷新重试。</Alert>}
    {counts && <>
      <Typography variant="caption" color="text.secondary">待办包含历史积压，今日创建待办 {counts.todayPending} 单。风险按任一 SLA 指标判断，已超时优先；挂起可能仍有其他指标超时。数据由后台计算，每分钟刷新，最早计算时间：{when(data.freshness.oldest)}。</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: `repeat(${data.diagnosticsAvailable ? 6 : 4}, 1fr)` }, gap: 1 }}>{Object.keys(names).filter(k => k !== 'stage' && (data.diagnosticsAvailable || !['missing', 'abnormal'].includes(k))).map(k => <Button variant={kind === k ? 'contained' : 'outlined'} key={k} onClick={() => choose(k)} sx={{ display: 'block', textAlign: 'left', p: 2 }}><Typography variant="body2">{names[k]}</Typography><Typography variant="h5">{counts[k]}{k === 'missing' ? <Typography component="span" variant="caption"> 个工作流</Typography> : null}</Typography></Button>)}</Box>
      <Alert severity="info">正常办结 {counts.completed} 单，有效评估 {counts.evaluated} 单，整体达标率 {counts.rate == null ? '暂无数据' : `${counts.rate}%`}（达标 {counts.met} / 有效评估 {counts.evaluated}）。异常结束 {counts.excluded} 单不计达标率，未评估 {counts.unassessed} 单；未配标准或数据不完整不算达标。</Alert>
      <Typography variant="subtitle2">阶段分析</Typography>
      <Typography variant="caption">统计所选时间段内正常办结、且由本人或本部门处理过的工单。点击阶段查看工单；部门数据同时受现有工单查看权限限制，多部门协作工单可能重复归属。</Typography>
      {data.stages.map((stage: any) => <Button key={stage.category} variant="text" sx={{ justifyContent: 'flex-start', gap: 2 }} onClick={() => { setKind('stage'); setCategory(stage.category); setPage(1); }}><span>{stage.name}</span><Box sx={{ flex: 1 }}><LinearProgress color="warning" variant="determinate" value={stage.total ? stage.overdue/stage.total*100 : 0} /></Box><span>超时 {stage.overdue} / {stage.total} 单 · 达标率 {stage.met+stage.overdue ? `${(stage.met/(stage.met+stage.overdue)*100).toFixed(1)}%` : '暂无数据'}</span></Button>)}
      {!data.stages.length && <Typography color="text.secondary" variant="body2">暂无已办结阶段数据</Typography>}
      <Typography variant="subtitle2">{names[kind]} · {data.total} {data.itemType === 'workflow' ? '个工作流' : '单'}</Typography>
      {['missing', 'abnormal'].includes(kind) && <Typography variant="caption" color="text.secondary">管理检查按授权工作流统计，不限于个人待办。未配标准仅列出当前发布版本尚无已生效服务标准的工作流；条件不匹配和计算问题归入数据异常。</Typography>}
      {data.itemType === 'workflow' ? <Box sx={{ overflowX:'auto', opacity: loading ? 0.5 : 1, pointerEvents: loading ? 'none' : 'auto' }}><Table size="small"><TableHead><TableRow>{['工作流名称','配置状态','操作'].map(v => <TableCell key={v}>{v}</TableCell>)}</TableRow></TableHead><TableBody>
        {data.items.map((item: any) => <TableRow key={item.workflowId}><TableCell>{item.name}</TableCell><TableCell><Chip size="small" label="未配标准" /></TableCell><TableCell>{data.canConfigureSla ? <Button onClick={() => navigate('/service/catalog')}>配置标准</Button> : <Typography variant="caption">请联系服务标准管理员配置</Typography>}</TableCell></TableRow>)}
        {!data.items.length && <TableRow><TableCell colSpan={3}>暂无未配标准的工作流</TableCell></TableRow>}
      </TableBody></Table></Box> : <Box sx={{ overflowX: 'auto', opacity: loading ? 0.5 : 1, pointerEvents: loading ? 'none' : 'auto' }}><Table size="small"><TableHead><TableRow>{['工单编号','工单标题','创建时间','指标状态','截止时间','操作'].map(v => <TableCell key={v}>{v}</TableCell>)}</TableRow></TableHead><TableBody>
        {data.items.map((item: any) => <TableRow key={item.id}><TableCell>{item.sn}</TableCell><TableCell>{item.title || '未填写标题'}</TableCell><TableCell>{when(item.createdAt)}</TableCell><TableCell><Stack><Typography variant="caption">{item.sla?.name}</Typography><Chip size="small" label={states[item.sla?.state] || '待计算或未配置'} /></Stack></TableCell><TableCell>{when(item.sla?.dueAt)}</TableCell><TableCell><Button onClick={() => navigate(`/ticket/${item.id}`)}>查看工单</Button></TableCell></TableRow>)}
        {!data.items.length && <TableRow><TableCell colSpan={6}>暂无工单</TableCell></TableRow>}
      </TableBody></Table></Box>}
      <Stack direction="row" justifyContent="flex-end" alignItems="center"><Button disabled={page <= 1 || loading} onClick={() => setPage(p => p-1)}>上一页</Button><Typography variant="caption">第 {page} 页</Typography><Button disabled={page*20 >= data.total || loading} onClick={() => setPage(p => p+1)}>下一页</Button></Stack>
    </>}
  </Stack></Paper>;
}
