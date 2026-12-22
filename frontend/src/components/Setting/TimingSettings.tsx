import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Paper, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography } from '@mui/material';
import apiClient from '../../services/api';
import TimingRunConsole from './TimingRunConsole';

const slotsText = (slots: string[][]) => slots.map(slot => slot.join('-')).join(',');
const parseSlots = (value: string) => value.trim() ? value.split(/[,，]/).map(part => part.trim().split('-').map(time => time.trim())) : [];
const states: Record<string, string> = { idle: '未运行', queued: '排队中', running: '运行中', success: '成功', failed: '失败' };

export default function TimingSettings() {
  const [tab, setTab] = useState('category'), [rules, setRules] = useState<any[]>([]), [job, setJob] = useState<any>(null);
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [edit, setEdit] = useState<any>(null);
  const [slots, setSlots] = useState('09:00-12:00,13:00-18:00'), [exceptions, setExceptions] = useState<{ day: string; slots: string }[]>([]), [recalculate, setRecalculate] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const load = useCallback(async () => {
    try { const response = await apiClient.get('/api/v1.0/manage/timing');
      if (response.data.code !== 0) throw Error(response.data.msg);
      setRules(response.data.data.rules); setJob(response.data.data.job || null);
    } catch (err: any) { setError(err.message || '配置加载失败'); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!['queued', 'running'].includes(job?.state)) return;
    let stopped = false, refreshing = false;
    const timer = window.setInterval(async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const response = await apiClient.get('/api/v1.0/manage/timing', { params: { runtimeOnly: true } });
        if (!stopped && response.data.code === 0 && response.data.data.job) {
          setJob((previous: any) => ({ ...response.data.data.job, intervalMinutes: previous.intervalMinutes, useLatestRules: previous.useLatestRules }));
        }
      } catch { /* Keep the last confirmed result; the manual refresh remains available. */ }
      finally { refreshing = false; }
    }, 5000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [job?.state]);
  const post = async (data: any) => {
    if (busy) return;
    setBusy(true); setError(''); setMessage('');
    try { const response = await apiClient.post('/api/v1.0/manage/timing', data);
      if (response.data.code !== 0) throw Error(response.data.msg);
      setMessage(data.operation === 'run' ? '统计任务已入队，请稍后刷新状态' : data.operation === 'toggle_job'
        ? data.enabled ? '已启用定时统计' : '已停用定时统计；已排队或运行的任务会继续完成，原始计时继续记录'
        : '已保存'); setEdit(null); await load();
    } catch (err: any) { setError(err.message || '保存失败'); }
    finally { setBusy(false); }
  };
  const open = (row?: any) => {
    const next = row || { kind: tab, code: '', name: '', enabled: true, data: { timezone: 'Asia/Shanghai', weekdays: [0, 1, 2, 3, 4] } };
    setEdit({ ...next, data: { ...next.data } }); setSlots(slotsText(next.data.slots || [['09:00', '12:00'], ['13:00', '18:00']]));
    setExceptions(Array.isArray(next.data.exceptions) ? next.data.exceptions.map((row: any) => ({ day: row.date, slots: slotsText(row.slots) })) : []);
  };
  const save = () => {
    if (edit.kind === 'policy' && (exceptions.some(row => !row.day) || new Set(exceptions.map(row => row.day)).size !== exceptions.length)) { setError('日期例外不能为空或重复'); return; }
    post({ ...edit, data: edit.kind === 'policy' ? { ...edit.data, slots: parseSlots(slots), exceptions: exceptions.map(row => ({ date: row.day, slots: parseSlots(row.slots) })) } : {} });
  };
  return <Paper sx={{ p: 3 }}><Stack spacing={2}>
    <Stack direction="row" spacing={1} flexWrap="wrap" alignItems="center">
      <Typography variant="h5" sx={{ mr: 'auto' }}>统计任务</Typography>
      {job && <><Chip label={job.enabled ? '定时统计已启用' : '定时统计已停用'} color={job.enabled ? 'success' : 'default'} />
        <Button variant="outlined" color={job.enabled ? 'warning' : 'primary'} disabled={busy} onClick={() => post({ operation: 'toggle_job', enabled: !job.enabled })}>{job.enabled ? '停用定时统计' : '启用定时统计'}</Button></>}
      <Button onClick={() => setHelpOpen(true)}>使用说明</Button>
    </Stack>
    <Typography variant="body2" color="text.secondary">停用仅停止后续自动统计，原始计时继续保留。</Typography>
    {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}{message && <Alert severity="success">{message}</Alert>}
    <Tabs value={tab} onChange={(_, value) => setTab(value)}><Tab value="category" label="节点业务分类" /><Tab value="policy" label="服务时间与工作日历" /><Tab value="job" label="任务调度" /></Tabs>
    {tab !== 'job' ? <>
      <Box><Button variant="outlined" onClick={() => open()}>新增{tab === 'category' ? '业务分类' : '服务方案'}</Button></Box>
      <Table size="small"><TableHead><TableRow>{['名称', '编码', '版本', '状态', '操作'].map(label => <TableCell key={label}>{label}</TableCell>)}</TableRow></TableHead><TableBody>
        {rules.filter(row => row.kind === tab).map(row => {
          const fixed = row.kind === 'category' && ['application', 'end'].includes(row.code);
          const cannotDisable = fixed || (row.kind === 'policy' && row.code === '24x7');
          return <TableRow key={row.code}><TableCell>{row.name}</TableCell><TableCell>{row.code}</TableCell><TableCell>v{row.revision}</TableCell><TableCell><Chip size="small" color={row.enabled ? 'success' : 'default'} label={row.enabled ? '已启用' : '已停用'} /></TableCell><TableCell><Button disabled={busy || fixed} onClick={() => open(row)}>编辑</Button><Button disabled={busy || cannotDisable} color={row.enabled ? 'warning' : 'primary'} onClick={() => post({ ...row, enabled: !row.enabled })}>{row.enabled ? '停用' : '启用'}</Button>{fixed && <Typography variant="caption" color="text.secondary">系统固定</Typography>}{row.kind === 'policy' && row.code === '24x7' && <Typography variant="caption" color="text.secondary">默认方案不可停用</Typography>}</TableCell></TableRow>;
        })}
      </TableBody></Table>
    </> : job && <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">页面右上角可直接启用或停用定时统计，无需另行保存。停用期间仍可手动统计。</Typography>
      <TextField type="number" label="汇总周期（分钟）" value={job.intervalMinutes} inputProps={{ min: 5, max: 1440 }} onChange={event => setJob({ ...job, intervalMinutes: Number(event.target.value) })} sx={{ maxWidth: 300 }} />
      <FormControlLabel control={<Checkbox checked={job.useLatestRules} onChange={event => { setJob({ ...job, useLatestRules: event.target.checked }); setRecalculate(true); }} />} label="统计按最新服务方案与日历计算（切换后将重算历史；原始快照保留）" />
      <FormControlLabel control={<Checkbox checked={recalculate} onChange={event => setRecalculate(event.target.checked)} />} label="下次汇总重算全部计时明细（修改节假日后可使用）" />
      <Typography>最近状态：{states[job.state] || job.state}</Typography>
      <Typography variant="body2">开始：{job.startedAt || '—'}　完成：{job.finishedAt || '—'}　下次计划：{job.nextRunAt || '首次调度时确定'}</Typography>
      {job.error && <Alert severity="error">{job.error}</Alert>}
      <TimingRunConsole job={job} />
      <Stack direction="row" gap={1}><Button disabled={busy || ['queued', 'running'].includes(job.state)} variant="contained" onClick={() => post({ operation: 'job', enabled: job.enabled, intervalMinutes: job.intervalMinutes, useLatestRules: job.useLatestRules, recalculate })}>保存任务配置</Button><Button disabled={busy || ['queued', 'running'].includes(job.state)} onClick={() => post({ operation: 'run' })}>立即统计</Button><Button onClick={load}>刷新状态</Button></Stack>
    </Stack>}
  </Stack>
  <Dialog open={helpOpen} onClose={() => setHelpOpen(false)} maxWidth="md" fullWidth><DialogTitle>统计任务使用说明</DialogTitle><DialogContent dividers><Stack spacing={2}>
    <Typography fontWeight={600}>如何停用或重新启用？</Typography>
    <Typography variant="body2">点击页面右上角“停用定时统计”立即保存，无需再点保存配置。停用后不再自动发起统计；已排队或正在运行的任务继续完成。原始流转时间仍正常记录，已有报表不会删除。需要恢复时点击“启用定时统计”，也可在停用期间点击“立即统计”手动执行。</Typography>
    <Typography fontWeight={600}>节点业务分类</Typography>
    <Typography variant="body2">把初审、复审归为审批，交付归为实施，验收归为验证，再到流程设计的节点属性中选择。列表操作列可直接启用或停用分类。停用后不能用于新发布配置，历史工单保留原分类快照。申请、结束为系统固定分类，不能修改或停用。</Typography>
    <Typography fontWeight={600}>服务时间与工作日历</Typography>
    <Typography variant="body2">7×24 默认全天计时；5×8 默认按工作日及工作时段计算，扣除午休与非工作时间。节假日通过“日期例外”配置，留空为休假，填写工作时段为调休补班。开始节点设置工作流默认方案，其他节点可以单独覆盖。系统默认7×24方案不能停用。</Typography>
    <Typography fontWeight={600}>任务调度与历史重算</Typography>
    <Typography variant="body2">在“任务调度”中设置统计周期，保存后生效。修改日历后，可选择重算全部明细；按原始规则快照或最新规则计算由对应选项控制。统计由后台服务执行，排队或失败时可刷新状态查看原因，运行中不会重复入队。</Typography>
    <Typography fontWeight={600}>如何理解时间？</Typography>
    <Typography variant="body2">原始耗时忠实记录时间跨度，服务耗时按日历扣除非服务时段。申请有效填写时间为估算值；并行节点耗时不能直接相加作为整单耗时。报表在“服务目录 → 计时日报”查看，日期按北京时间分日。</Typography>
  </Stack></DialogContent><DialogActions><Button onClick={() => setHelpOpen(false)}>关闭</Button></DialogActions></Dialog>
  <Dialog open={!!edit} onClose={() => !busy && setEdit(null)} maxWidth="md" fullWidth><DialogTitle>{edit?.kind === 'category' ? '节点业务分类' : '服务时间与工作日历'}</DialogTitle><DialogContent dividers>{edit && <Stack spacing={2}>
    <TextField label="名称" value={edit.name} onChange={event => setEdit({ ...edit, name: event.target.value })} />
    <TextField label="编码" disabled={!!edit.revision} value={edit.code} helperText="小写英文字母、数字、下划线；引用后不能更改编码" onChange={event => setEdit({ ...edit, code: event.target.value })} />
    <FormControlLabel control={<Checkbox checked={edit.enabled} onChange={event => setEdit({ ...edit, enabled: event.target.checked })} />} label="启用（停用后不能用于新发布配置，历史工单继续使用快照）" />
    {edit.kind === 'policy' && <>
      <TextField label="时区" value={edit.data.timezone || 'Asia/Shanghai'} onChange={event => setEdit({ ...edit, data: { ...edit.data, timezone: event.target.value } })} />
      <Stack direction="row" flexWrap="wrap">{['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map((label, day) => <FormControlLabel key={day} label={label} control={<Checkbox checked={edit.data.weekdays?.includes(day)} onChange={event => setEdit({ ...edit, data: { ...edit.data, weekdays: event.target.checked ? [...(edit.data.weekdays || []), day] : edit.data.weekdays.filter((item: number) => item !== day) } })} />} />)}</Stack>
      <TextField label="工作时段" value={slots} onChange={event => setSlots(event.target.value)} helperText="例如 09:00-12:00,13:00-18:00；全天填写 00:00-24:00，跨天请拆成两天" />
      <Typography variant="subtitle2">节假日／调休补班（指定日期优先于星期规则）</Typography>
      {exceptions.map((row, index) => <Stack direction="row" gap={1} key={index}><TextField type="date" size="small" label="日期" InputLabelProps={{ shrink: true }} value={row.day} onChange={event => setExceptions(exceptions.map((item, current) => current === index ? { ...item, day: event.target.value } : item))} /><TextField fullWidth size="small" label="当日工作时段（留空为休假）" value={row.slots} onChange={event => setExceptions(exceptions.map((item, current) => current === index ? { ...item, slots: event.target.value } : item))} /><Button onClick={() => setExceptions(exceptions.filter((_, current) => current !== index))}>移除</Button></Stack>)}
      <Button onClick={() => setExceptions([...exceptions, { day: '', slots: '' }])}>添加日期例外</Button>
    </>}
    {error && <Alert severity="error">{error}</Alert>}
  </Stack>}</DialogContent><DialogActions><Button disabled={busy} onClick={() => setEdit(null)}>取消</Button><Button disabled={busy || !edit?.name || !edit?.code} onClick={save}>保存新版本</Button></DialogActions></Dialog>
  </Paper>;
}
