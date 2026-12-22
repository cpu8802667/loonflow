import RemoteUserPicker from '../../commonComponents/RemoteUserPicker';
import BranchOrganizationPicker from './BranchOrganizationPicker';
import { useEffect, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Accordion, AccordionDetails, AccordionSummary, Alert, Autocomplete, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import Delete from '@mui/icons-material/Delete';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { getWorkflowList, getWorkflowVersionList, getWorkflowDetail } from '../../../services/workflow';
import { IFormSchema } from '../../../types/workflow';
import { formFields } from '../../../utils/fieldVisibility';
import ConditionExpressionEditor, { ConditionValueInput } from './ConditionExpressionEditor';
import apiClient from '../../../services/api';

function TaskEditor({ task, schema, onChange, onRemove, hook }: any) {
  const [flows, setFlows] = useState<any[]>([]), [query, setQuery] = useState('');
  const [versions, setVersions] = useState<any[]>([]), [targets, setTargets] = useState<any[]>([]), [error, setError] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false), [samples, setSamples] = useState<Record<string, any>>({}), [preview, setPreview] = useState<any[]>([]), [previewBusy, setPreviewBusy] = useState(false);
  useEffect(() => { let cancelled = false; const timer = setTimeout(() => {
    getWorkflowList(query, 1, 100, 'published').then(response => { if (!cancelled && response.code === 0) setFlows(response.data.workflowInfoList.filter((row: any) => row.isActive !== false)); })
      .catch(() => { if (!cancelled) setError('工作流加载失败'); });
  }, 350); return () => { cancelled = true; clearTimeout(timer); }; }, [query]);
  useEffect(() => { let cancelled = false; setVersions([]); setTargets([]);
    if (task.workflowId) getWorkflowVersionList(task.workflowId, '', 1, 100).then(response => {
      if (!cancelled && response.code === 0) setVersions(response.data.versionInfoList.filter((row: any) => row.type !== 'archived'));
    }).catch(() => { if (!cancelled) setError('版本加载失败'); });
    return () => { cancelled = true; };
  }, [task.workflowId]);
  const followsCurrent = task.versionMode === 'current' || !task.versionName;
  const resolvedVersion = followsCurrent ? versions.find(version => version.type === 'default')?.name : task.versionName;
  useEffect(() => { let cancelled = false; setTargets([]);
    if (task.workflowId && resolvedVersion) getWorkflowDetail(task.workflowId, resolvedVersion).then(response => {
      if (!cancelled && response.code === 0) setTargets(formFields(response.data.workflowFullDefination.formSchema).filter(field => !['sensitive', 'externaldata', 'file', 'image', 'sn'].includes(field.type)));
    }).catch(() => { if (!cancelled) setError('子工单字段加载失败'); });
    return () => { cancelled = true; };
  }, [task.workflowId, resolvedVersion]);
  const sources = formFields(schema).filter(field => !['sensitive', 'externaldata', 'file', 'image'].includes(field.type));
  const mappings = task.fieldMappings || [];
  const previewKeys = new Set<string>(mappings.flatMap((mapping: any) => mapping.sourceType === 'parent_field' ? [mapping.sourceKey] : mapping.sourceType === 'template' ? Array.from(String(mapping.value || '').matchAll(/\{([^{}]+)\}/g), match => match[1]) : []));
  const runPreview = async () => {
    setPreviewBusy(true); setError(''); setPreview([]);
    try {
      const values = Object.fromEntries(sources.filter(source => previewKeys.has(source.componentKey)).map(source => [source.componentKey, samples[source.componentKey] ?? source.props?.value ?? '']));
      const response = await apiClient.post('/api/v1.0/workflows/child_mapping_preview', { task, values });
      if (response.data.code !== 0) throw Error(response.data.msg);
      setPreview(response.data.data.mappings);
    } catch (err: any) { setError(err.message || '预览失败，请检查映射配置'); } finally { setPreviewBusy(false); }
  };
  const updateMapping = (index: number, partial: any) => onChange({ ...task, fieldMappings: mappings.map((mapping: any, i: number) => i === index ? { ...mapping, ...partial } : mapping) });
  return <Paper variant="outlined" sx={{ p: 1.5 }}><Stack spacing={2}>
    <Stack direction="row" alignItems="center"><TextField size="small" fullWidth label="任务名称" value={task.name || ''} onChange={e => onChange({ ...task, name: e.target.value })} /><IconButton aria-label="删除子任务" onClick={onRemove}><Delete /></IconButton></Stack>
    {error && <Alert severity="warning">{error}</Alert>}
    <Autocomplete size="small" options={flows} getOptionLabel={row => row.name || '未命名工作流'} filterOptions={rows => rows} isOptionEqualToValue={(a, b) => a.workflowId === b.workflowId}
      value={flows.find(row => row.workflowId === task.workflowId) || (task.workflowId ? { workflowId: task.workflowId, name: task.workflowName || '已选工作流' } : null)}
      onInputChange={(_, value, reason) => { if (reason === 'input') setQuery(value); }} onChange={(_, row) => onChange({ ...task, workflowId: row?.workflowId || '', workflowName: row?.name || '', versionName: '', fieldMappings: [] })}
      renderInput={params => <TextField {...params} label="子工作流" helperText="输入名称搜索，选择已启用的工作流" />} />
    <TextField select size="small" label="子流程版本" value={followsCurrent ? '__current__' : task.versionName} helperText="默认使用生成批次时的当前发布版本，同一批次重试沿用已确定版本。"
      onChange={e => onChange({ ...task, versionMode: e.target.value === '__current__' ? 'current' : 'fixed', versionName: e.target.value === '__current__' ? '' : e.target.value, fieldMappings: [] })}>
      <MenuItem value="__current__">当前发布版本{versions.find(version => version.type === 'default') ? `（${versions.find(version => version.type === 'default').name}）` : ''}</MenuItem>
      {versions.map(version => <MenuItem key={version.id} value={version.name}>{version.name}</MenuItem>)}</TextField>
    <TextField select size="small" label="创建后如何处理" value={task.creationMode || 'submit'} onChange={e => onChange({ ...task, creationMode: e.target.value })}><MenuItem value="draft">先创建草稿，由指定人员补充提交</MenuItem><MenuItem value="submit">信息完整时自动提交</MenuItem></TextField>
    {task.creationMode === 'draft' && <>
      <TextField select size="small" label="草稿接收对象" value={task.recipientType || 'users'} onChange={e => onChange({ ...task, recipientType: e.target.value, recipientIds: [] })}><MenuItem value="users">指定用户／多人（任一人提交）</MenuItem><MenuItem value="roles">指定工单角色（任一成员提交）</MenuItem></TextField>
      {task.recipientType === 'roles' ? <BranchOrganizationPicker kind="role" ids={task.recipientIds || []} onChange={ids => onChange({ ...task, recipientIds: ids })} /> : <RemoteUserPicker label="草稿接收人" ids={task.recipientIds || []} onChange={ids => onChange({ ...task, recipientIds: ids })} />}
    </>}
    <Alert severity="warning">子工单必填字段可以暂不映射，不阻止发布。草稿由接收人补充后提交；选择自动提交时，信息不完整会创建失败并等待重试。</Alert>
    {hook ? <Alert severity="info">钩子创建子工单时携带父工单ID、父节点ID、child_batch_id（当前有效批次）和 child_task_key：{task.key}。同一任务重复请求返回已生成工单，不重复创建。</Alert> : <>
      <Typography fontWeight={600}>字段映射</Typography>
      {mappings.map((mapping: any, index: number) => {
        const target = targets.find(field => field.componentKey === mapping.targetKey);
        const source = sources.find(field => field.componentKey === mapping.sourceKey);
        return <Stack key={index} spacing={1} sx={{ p: 2, bgcolor: 'grey.50', display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1.1fr 1fr 1.3fr 1fr' }, gap: 2, alignItems: 'start' }}>
          <Stack direction="row"><Autocomplete fullWidth size="small" options={targets} value={target || null} getOptionLabel={field => field.componentName} isOptionEqualToValue={(a, b) => a.componentKey === b.componentKey}
            onChange={(_, field) => updateMapping(index, { targetKey: field?.componentKey || '' })} renderInput={params => <TextField {...params} label="子工单字段" />} /><IconButton aria-label="删除映射" onClick={() => onChange({ ...task, fieldMappings: mappings.filter((_: any, i: number) => i !== index) })}><Delete fontSize="small" /></IconButton></Stack>
          <TextField select size="small" label="值来源" value={mapping.sourceType} onChange={e => updateMapping(index, { sourceType: e.target.value, value: '', sourceKey: '' })}><MenuItem value="parent_field">复制父工单字段</MenuItem><MenuItem value="constant">填写固定值</MenuItem><MenuItem value="template">拼接文本</MenuItem></TextField>
          {mapping.sourceType === 'parent_field' ? <Autocomplete size="small" options={sources} value={sources.find(field => field.componentKey === mapping.sourceKey) || null} getOptionLabel={field => field.componentName}
            isOptionEqualToValue={(a, b) => a.componentKey === b.componentKey} onChange={(_, field) => updateMapping(index, { sourceKey: field?.componentKey || '' })} renderInput={params => <TextField {...params} label="父工单字段" />} /> : mapping.sourceType === 'template' ? <>
              <TextField size="small" label="文本内容" value={mapping.value || ''} onChange={e => updateMapping(index, { value: e.target.value })} />
              <Autocomplete size="small" options={sources} value={null} getOptionLabel={field => field.componentName} onChange={(_, field) => { if (field) updateMapping(index, { value: (mapping.value || '') + '{' + field.componentKey + '}' }); }} renderInput={params => <TextField {...params} label="插入父工单字段" />} />
            </> : <ConditionValueInput rule={{ id: '', fieldName: '', fieldType: target?.type || 'text', operator: '==', value: mapping.value ?? '' }} field={target ? { key: target.componentKey, label: target.componentName, type: target.type, options: target.props?.optionsWithKeys } : undefined} onChange={value => updateMapping(index, { value })} />}
          <TextField select size="small" label="值转换" value={mapping.transform || 'none'} onChange={e => updateMapping(index, { transform: e.target.value })}>
            <MenuItem value="none">直接复制，不转换</MenuItem><MenuItem value="number">数字换算</MenuItem><MenuItem value="date">日期格式转换</MenuItem>
            {!!source?.props?.optionsWithKeys?.length && !!target?.props?.optionsWithKeys?.length && <MenuItem value="option_map">选项对应转换</MenuItem>}
          </TextField>
          {mapping.transform === 'number' && <Stack direction="row" spacing={1}><TextField size="small" label="乘以" type="number" value={mapping.factor ?? '1'} onChange={e => updateMapping(index, { factor: e.target.value })} /><TextField size="small" label="再加上" type="number" value={mapping.offset ?? '0'} onChange={e => updateMapping(index, { offset: e.target.value })} /></Stack>}
          {mapping.transform === 'date' && <TextField select size="small" label="输出格式" value={mapping.dateFormat || 'date'} onChange={e => updateMapping(index, { dateFormat: e.target.value })}><MenuItem value="date">日期：2026-12-18</MenuItem><MenuItem value="datetime">日期时间：2026-12-18T09:30:00</MenuItem><MenuItem value="compact">紧凑日期：20261218</MenuItem></TextField>}
          {mapping.transform === 'option_map' && (source?.props?.optionsWithKeys || []).map((option: any) => <TextField key={option.key} select size="small" label={`${option.label} 对应子工单选项`} value={(mapping.optionMap || []).find((row: any) => row.from === option.key)?.to || ''}
            onChange={e => updateMapping(index, { optionMap: [...(mapping.optionMap || []).filter((row: any) => row.from !== option.key), { from: option.key, to: e.target.value }] })}><MenuItem value="">请选择对应选项</MenuItem>{(target?.props?.optionsWithKeys || []).map((targetOption: any) => <MenuItem key={targetOption.key} value={targetOption.key}>{targetOption.label}</MenuItem>)}</TextField>)}
        </Stack>;
      })}
      <Button disabled={!resolvedVersion} onClick={() => onChange({ ...task, fieldMappings: [...mappings, { targetKey: '', sourceType: 'parent_field', sourceKey: '' }] })}>添加字段映射</Button>
      <Button variant="outlined" disabled={!mappings.length} onClick={() => { setPreviewOpen(true); setPreview([]); }}>模拟映射预览</Button>
    </>}
    <Accordion variant="outlined" disableGutters><AccordionSummary expandIcon={<ExpandMore />}><Typography variant="subtitle2">生成条件 · {task.conditions?.length ? `已配置 ${task.conditions.length} 组` : '始终生成'}</Typography></AccordionSummary><AccordionDetails><ConditionExpressionEditor value={task.conditions || []} onChange={conditions => onChange({ ...task, conditions })} formSchema={schema} /></AccordionDetails></Accordion>
    <Dialog open={previewOpen} onClose={() => setPreviewOpen(false)} fullWidth maxWidth="sm"><DialogTitle>模拟字段映射</DialogTitle><DialogContent><Stack spacing={2}>
      <Alert severity="info">填写父工单模拟值，检查字段复制与转换结果；不会创建工单或发送通知。这里只预览已配置映射的字段。</Alert>
      {sources.filter(source => previewKeys.has(source.componentKey)).map(source => <Stack key={source.componentKey} spacing={1}><Typography>{source.componentName}</Typography><ConditionValueInput rule={{ id: '', fieldName: source.componentKey, fieldType: source.type, operator: '==', value: samples[source.componentKey] ?? source.props?.value ?? '' }}
        field={{ key: source.componentKey, label: source.componentName, type: source.type, options: source.props?.optionsWithKeys }} onChange={value => { setSamples(previous => ({ ...previous, [source.componentKey]: value })); setPreview([]); }} /></Stack>)}
      {error && <Alert severity="warning">{error}</Alert>}
      {preview.map(row => <Paper key={row.fieldKey} variant="outlined" sx={{ p: 1.5 }}><Typography fontWeight={600}>{targets.find(target => target.componentKey === row.fieldKey)?.componentName || row.fieldKey}</Typography><Typography sx={{ overflowWrap: 'anywhere' }}>{typeof row.value === 'object' ? JSON.stringify(row.value) : String(row.value ?? '')}</Typography></Paper>)}
    </Stack></DialogContent><DialogActions><Button onClick={() => setPreviewOpen(false)}>关闭</Button><Button disabled={previewBusy} onClick={runPreview}>预览结果</Button></DialogActions></Dialog>
  </Stack></Paper>;
}

export default function ChildTicketConfig({ properties, schema, onChange }: { properties: any; schema: IFormSchema; onChange: (partial: any) => void }) {
  const [open, setOpen] = useState(false);
  const [expandedTask, setExpandedTask] = useState<string | false>(false);
  const tasks = properties.childTasks || [];
  return <Stack spacing={2}>
    <Typography variant="body2">已配置 {tasks.length} 个子任务 · {properties.childGeneration === 'hook' ? '钩子生成' : '可视化生成'}</Typography>
    {tasks.map((task: any) => <Typography key={task.key} variant="body2" color="text.secondary">{task.name} → {task.workflowName || '尚未选择工作流'} {task.versionMode === 'current' || !task.versionName ? '（当前发布版本）' : task.versionName}</Typography>)}
    <Button variant="outlined" onClick={() => { setExpandedTask(tasks.length === 1 ? tasks[0].key : false); setOpen(true); }}>配置子工单</Button>
    <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="lg"><DialogTitle>子工单配置</DialogTitle><DialogContent dividers><Stack spacing={2}>
    <Alert severity="info">父工单停留在此节点，当前批次子任务全部办结、强制关闭或删除后自动推进。请只保留一条非驳回出线；没有匹配任务时停留并提示，不自动跳过。</Alert>
    <TextField select size="small" label="子工单生成方式" value={properties.childGeneration || 'visual'} onChange={e => onChange({ childGeneration: e.target.value })}><MenuItem value="visual">可视化字段映射</MenuItem><MenuItem value="hook">已有钩子创建并关联</MenuItem></TextField>
    <Typography variant="caption" color="text.secondary">继承父工单申请人；失败重试沿用原批次，离开节点后旧批次失效。</Typography>
    {tasks.map((task: any, index: number) => <Accordion key={task.key} expanded={expandedTask === task.key} onChange={(_, expanded) => setExpandedTask(expanded ? task.key : false)} disableGutters><AccordionSummary expandIcon={<ExpandMore />}><Typography fontWeight={600}>{index + 1}. {task.name || '未命名任务'} · {task.workflowName || '待选择工作流'} {task.versionMode === 'current' || !task.versionName ? '（当前发布版本）' : task.versionName}</Typography></AccordionSummary><AccordionDetails><TaskEditor task={task} schema={schema} hook={properties.childGeneration === 'hook'} onRemove={() => onChange({ childTasks: tasks.filter((_: any, i: number) => i !== index) })}
      onChange={(next: any) => onChange({ childTasks: tasks.map((row: any, i: number) => i === index ? next : row) })} /></AccordionDetails></Accordion>)}
    <Button variant="outlined" disabled={tasks.length >= 30} onClick={() => { const key = uuidv4(); setExpandedTask(key); onChange({ childTasks: [...tasks, { key, name: '子工单任务', workflowId: '', versionName: '', creationMode: 'draft', recipientType: 'users', recipientIds: [], fieldMappings: [] }] }); }}>添加子工单任务</Button>
    </Stack></DialogContent><DialogActions><Typography variant="caption" color="text.secondary" sx={{ mr: 2 }}>配置已同步到编辑器，完成后请保存工作流。</Typography><Button onClick={() => setOpen(false)}>完成配置</Button></DialogActions></Dialog>
  </Stack>;
}
