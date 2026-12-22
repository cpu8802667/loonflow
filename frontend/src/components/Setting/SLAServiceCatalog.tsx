import { useCallback, useEffect, useState } from 'react';
import { Alert, Autocomplete, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import apiClient from '../../services/api';
import { getSimpleWorkflowList, getTicketCreationForm } from '../../services/workflow';
import RemoteUserPicker from '../commonComponents/RemoteUserPicker';
import ConditionExpressionEditor from '../Workflow/WorkflowProcess/ConditionExpressionEditor';

export default function SLAServiceCatalog() {
  const [items, setItems] = useState<any[]>([]), [rules, setRules] = useState<any[]>([]), [flows, setFlows] = useState<any[]>([]);
  const [edit, setEdit] = useState<any>(null), [schema, setSchema] = useState<any>({ componentInfoList: [] }), [conditional, setConditional] = useState(false);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [reasons, setReasons] = useState('');
  const load = useCallback(async () => {
    try {
      const [catalog, timing, workflows] = await Promise.all([apiClient.get('/api/v1.0/manage/sla/services'), apiClient.get('/api/v1.0/manage/timing'), getSimpleWorkflowList('', 1, 10000)]);
      if (catalog.data.code !== 0) throw Error(catalog.data.msg);
      if (timing.data.code !== 0) throw Error(timing.data.msg);
      if (workflows.code !== 0) throw Error(workflows.msg);
      setItems(catalog.data.data.items); setRules(timing.data.data.rules); setFlows(workflows.data.workflowInfoList);
    } catch (err: any) { setError(err.message || '目录加载失败'); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const workflowId = edit?.workflowId;
  useEffect(() => {
    setSchema({ componentInfoList: [] });
    if (!workflowId) return;
    let stopped = false;
    getTicketCreationForm(workflowId).then(response => {
      if (response.code !== 0) throw Error(response.msg);
      if (!stopped) setSchema({ ...response.data.formSchema, componentInfoList: response.data.formSchema.componentInfoList.map((row: any) => row.type !== 'row' ? row : {
        ...row, children: row.children.filter((field: any) => ['required', 'optional'].includes(field.componentPermission) && !field.props?.linkageControlled)
      }) });
    }).catch((err: any) => { if (!stopped) setError(err.message || '申请表单字段加载失败'); });
    return () => { stopped = true; };
  }, [workflowId]);
  const open = (row?: any) => {
    setError(''); setConditional(!!row?.conditions?.length); setReasons((row?.pauseReasons || ['等待申请人补充资料', '等待外部资源']).join('\n'));
    setEdit(row ? { ...row, policyCode: row.policy.code, effectiveFrom: '', targets: row.targets.map((target: any) => ({ ...target, hours: target.seconds/3600 })) }
      : { code: '', name: '', description: '', workflowId: '', enabled: true, policyCode: '24x7', warningPercent: 80, ownerId: '',
        targets: [{ scope: 'overall', category: '', hours: 16 }], conditions: [], pauseCategories: [], allowTicketHold: false, effectiveFrom: '' });
  };
  const post = async (data: any) => {
    setBusy(true); setError('');
    try {
      const response = await apiClient.post('/api/v1.0/manage/sla/services', data);
      if (response.data.code !== 0) throw Error(response.data.msg);
      setEdit(null); await load();
    } catch (err: any) { setError(err.message || '保存失败'); }
    finally { setBusy(false); }
  };
  const save = () => {
    if (conditional && !edit.conditions.length) { setError('请添加匹配条件，或取消按条件匹配以设置默认目录'); return; }
    post({ ...edit, effectiveFrom: edit.effectiveFrom ? new Date(edit.effectiveFrom).toISOString() : undefined,
      conditions: conditional ? edit.conditions : [], targets: edit.targets.map((target: any) => ({ scope: target.scope, category: target.category, name: target.scope === 'stage' ? rules.find(rule => rule.kind === 'category' && rule.code === target.category)?.name : undefined, seconds: Number(target.hours)*3600 })),
      pauseReasons: reasons.split('\n').map(reason => reason.trim()).filter(Boolean) });
  };
  const categories = rules.filter(rule => rule.kind === 'category' && rule.enabled && !['application', 'end'].includes(rule.code));
  return <Paper sx={{ p: 3 }}><Stack spacing={2}>
    <Typography variant="h5">服务标准</Typography>
    <Alert severity="info">服务目录关联工作流，定义整体、首次响应和阶段目标。修改目录不追溯改变旧工单承诺，条件冲突不会随意选用。停用目录只影响后续SLA匹配，工单申请权限仍由工作流控制。</Alert>
    <Stack direction="row" gap={1}><Button variant="outlined" onClick={() => open()}>新增服务目录</Button><Button onClick={load}>刷新目录</Button></Stack>
    {error && !edit && <Alert severity="error">{error}</Alert>}
    <Table size="small"><TableHead><TableRow>{['服务名称', '编码', '工作流', '版本', '整体目标', '状态', '操作'].map(name => <TableCell key={name}>{name}</TableCell>)}</TableRow></TableHead><TableBody>
      {items.map(row => <TableRow key={row.id}><TableCell>{row.name}</TableCell><TableCell>{row.code}</TableCell><TableCell>{flows.find(flow => flow.workflowId === row.workflowId)?.name || row.workflowId}</TableCell><TableCell>v{row.revision}</TableCell><TableCell>{(row.targets.find((target: any) => target.scope === 'overall')?.seconds || 0)/3600} 服务小时</TableCell><TableCell>{row.enabled ? '启用' : '停用'}</TableCell><TableCell><Button disabled={busy} onClick={() => open(row)}>调整新版本</Button><Button disabled={busy} onClick={() => post({ ...row, effectiveFrom: undefined, enabled: !row.enabled })}>{row.enabled ? '停用' : '启用'}</Button></TableCell></TableRow>)}
      {!items.length && <TableRow><TableCell colSpan={7}>尚未配置服务目录。无目录工单不会默认为SLA达标。</TableCell></TableRow>}
    </TableBody></Table>
  </Stack><Dialog open={!!edit} onClose={() => !busy && setEdit(null)} maxWidth="md" fullWidth><DialogTitle>{edit?.revision ? '调整SLA目录：发布新版本' : '新增服务标准'}</DialogTitle><DialogContent dividers>{edit && <Stack spacing={2}>
    <TextField label="服务名称" helperText="面向使用者的服务项目名称，例如：标准虚机交付。" value={edit.name} onChange={event => setEdit({ ...edit, name: event.target.value })} />
    <TextField label="服务编码" helperText="固定标识，例如 VM_STANDARD；同一服务调整版本时保持不变，与工单编号无关。" disabled={!!edit.revision} value={edit.code} onChange={event => setEdit({ ...edit, code: event.target.value })} />
    <Autocomplete options={flows} disabled={!!edit.revision} value={flows.find(flow => flow.workflowId === edit.workflowId) || null} getOptionLabel={flow => flow.name} isOptionEqualToValue={(a, b) => a.workflowId === b.workflowId}
      onChange={(_, flow) => setEdit({ ...edit, workflowId: flow?.workflowId || '', conditions: [] })} renderInput={params => <TextField {...params} label="关联工作流" />} />
    <RemoteUserPicker multiple={false} label="服务负责人" ids={edit.ownerId ? [edit.ownerId] : []} onChange={ids => setEdit({ ...edit, ownerId: ids[0] || '' })} />
    <TextField label="服务说明" multiline value={edit.description} onChange={event => setEdit({ ...edit, description: event.target.value })} />
    <TextField select label="服务时间方案" value={edit.policyCode} onChange={event => setEdit({ ...edit, policyCode: event.target.value })}>{rules.filter(rule => rule.kind === 'policy' && (rule.enabled || rule.code === edit.policyCode)).map(rule => <MenuItem key={rule.code} value={rule.code}>{rule.name} · v{rule.revision}</MenuItem>)}</TextField>
    <TextField type="number" label="预警阈值（已消耗目标的百分比）" value={edit.warningPercent} inputProps={{ min: 1, max: 99 }} onChange={event => setEdit({ ...edit, warningPercent: Number(event.target.value) })} />
    <Typography variant="subtitle1">时效目标（服务小时）</Typography>
    {edit.targets.map((target: any, index: number) => <Stack key={index} direction="row" gap={1}>
      <TextField select label="指标" value={target.scope} disabled={index === 0} sx={{ minWidth: 150 }} onChange={event => setEdit({ ...edit, targets: edit.targets.map((item: any, current: number) => current === index ? { ...item, scope: event.target.value } : item) })}><MenuItem value="overall">整体办结</MenuItem><MenuItem value="response">首次有效响应</MenuItem><MenuItem value="stage">业务阶段</MenuItem></TextField>
      {target.scope === 'stage' && <TextField select fullWidth label="阶段分类" value={target.category} onChange={event => setEdit({ ...edit, targets: edit.targets.map((item: any, current: number) => current === index ? { ...item, category: event.target.value } : item) })}>{categories.map(rule => <MenuItem key={rule.code} value={rule.code}>{rule.name}</MenuItem>)}</TextField>}
      <TextField type="number" label="目标小时" value={target.hours} inputProps={{ min: 1/60, max: 8760, step: 'any' }} onChange={event => setEdit({ ...edit, targets: edit.targets.map((item: any, current: number) => current === index ? { ...item, hours: event.target.value } : item) })} />
      {index > 0 && <Button onClick={() => setEdit({ ...edit, targets: edit.targets.filter((_: any, current: number) => current !== index) })}>移除</Button>}
    </Stack>)}
    <Button onClick={() => setEdit({ ...edit, targets: [...edit.targets, { scope: 'stage', category: '', hours: 4 }] })}>添加阶段或响应目标</Button>
    <FormControlLabel label="按申请表单字段匹配此服务（不勾选为默认目录）" control={<Checkbox checked={conditional} onChange={event => setConditional(event.target.checked)} />} />
    {conditional && <ConditionExpressionEditor value={edit.conditions} onChange={conditions => setEdit({ ...edit, conditions })} formSchema={schema} includeApplicant={false} description="选择申请表单字段配置条件。满足任意条件组即可匹配；同一工作流有多个匹配目录时会标记配置冲突。" />}
    <Typography variant="subtitle1">挂起计时</Typography><Alert severity="info">挂起权限在工作流节点配置。挂起区间不计入有效停留和服务耗时；原始时间完整保留。并行节点仅扣除本节点挂起，整单挂起扣除整体时效。</Alert>
    <TextField multiline minRows={2} label="挂起原因（每行一项）" value={reasons} onChange={event => setReasons(event.target.value)} />
    <TextField label="新版本生效时间（留空立即生效）" type="datetime-local" InputLabelProps={{ shrink: true }} value={edit.effectiveFrom} onChange={event => setEdit({ ...edit, effectiveFrom: event.target.value })} />
    <FormControlLabel label="启用此目录版本" control={<Checkbox checked={edit.enabled} onChange={event => setEdit({ ...edit, enabled: event.target.checked })} />} />
    {error && <Alert severity="error">{error}</Alert>}
  </Stack>}</DialogContent><DialogActions><Button disabled={busy} onClick={() => setEdit(null)}>取消</Button><Button variant="contained" disabled={busy || !edit?.name || !edit?.code || !edit?.workflowId} onClick={save}>发布目录版本</Button></DialogActions></Dialog></Paper>;
}
