import { useEffect, useState } from 'react';
import { Add, DeleteOutline, ExpandLess, ExpandMore } from '@mui/icons-material';
import { Alert, Autocomplete, Box, Button, Chip, CircularProgress, Collapse, IconButton, MenuItem, Paper, Stack, TextField, Tooltip, Typography } from '@mui/material';
import apiClient from '../../../services/api';
import { TicketFieldFilter } from '../../../types/ticket';
import RemoteUserPicker from '../../commonComponents/RemoteUserPicker';
import BranchOrganizationPicker from '../../Workflow/WorkflowProcess/BranchOrganizationPicker';

type Field = { id: string; name: string; type: string; operators: string[]; options: { key: string; label: string }[] };
const operatorLabels: Record<string, string> = { contains: '包含', not_contains: '不包含', eq: '等于', ne: '不等于', gt: '大于／晚于', gte: '大于等于／不早于', lt: '小于／早于', lte: '小于等于／不晚于', between: '在范围内（含边界）', any: '包含任一项', all: '包含全部项', empty: '为空', not_empty: '不为空' };
const typeLabels: Record<string, string> = { text: '文本', textarea: '多行文本', number: '数字', date: '日期', time: '时间', datetime: '日期时间', select: '下拉选项', radio: '单选', checkbox: '复选', user: '人员', department: '部门' };
const dateTypes: Record<string, string> = { date: 'date', time: 'time', datetime: 'datetime-local' };
const adapt = (operator: string, value: any = '') => operator === 'between' ? (Array.isArray(value) && value.length === 2 ? value : [value || '', ''])
  : ['any', 'all'].includes(operator) ? (Array.isArray(value) ? value : value ? [value] : []) : Array.isArray(value) ? value[0] || '' : value;

function FilterValue({ field, condition, onChange }: { field: Field; condition: TicketFieldFilter; onChange: (value: any) => void }) {
  if (['empty', 'not_empty'].includes(condition.operator)) return <Typography color="text.secondary">无需填写比较值</Typography>;
  if (field.type === 'user') return <RemoteUserPicker label="选择人员" ids={condition.value || []} onChange={onChange} />;
  if (field.type === 'department') return <BranchOrganizationPicker kind="dept" ids={condition.value || []} onChange={onChange} />;
  if (['radio', 'select', 'checkbox'].includes(field.type)) {
    const multiple = ['any', 'all'].includes(condition.operator);
    return <TextField select fullWidth size="small" label="选择选项" value={condition.value || (multiple ? [] : '')}
      SelectProps={{ multiple, renderValue: value => (Array.isArray(value) ? value : [value]).map(key => field.options.find(option => option.key === key)?.label || key).join('、') }}
      onChange={event => onChange(event.target.value)}>
      {field.options.map(option => <MenuItem key={option.key} value={option.key}>{option.label}</MenuItem>)}
    </TextField>;
  }
  const input = (value: any, update: (value: string) => void, label: string) => <TextField fullWidth size="small" label={label}
    type={dateTypes[field.type] || (field.type === 'number' ? 'number' : 'text')} value={value ?? ''} onChange={event => update(event.target.value)}
    inputProps={field.type === 'number' ? { step: 'any' } : field.type === 'time' || field.type === 'datetime' ? { step: 1 } : { maxLength: 1000 }} InputLabelProps={dateTypes[field.type] ? { shrink: true } : undefined} />;
  if (condition.operator === 'between') return <Stack direction="row" gap={1} alignItems="center">
    {input(condition.value?.[0], value => onChange([value, condition.value?.[1] || '']), '起始值')}<Typography>至</Typography>
    {input(condition.value?.[1], value => onChange([condition.value?.[0] || '', value]), '结束值')}
  </Stack>;
  return input(condition.value, onChange, '比较值');
}

export default function FieldSearch({ workflowId, category, value, onChange, onApply, onClear }: {
  workflowId?: string; category: string; value: TicketFieldFilter[]; onChange: (value: TicketFieldFilter[]) => void; onApply: () => void; onClear: () => void;
}) {
  const [open, setOpen] = useState(false), [requestedVersion, setRequestedVersion] = useState(''), [metadata, setMetadata] = useState<any>(null), [loading, setLoading] = useState(false), [error, setError] = useState(''), [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open || !workflowId) return;
    let cancelled = false; setLoading(true); setError('');
    apiClient.get('/api/v1.0/tickets/search_fields', { params: { workflowId, category, versionId: requestedVersion || undefined } }).then(response => {
      if (response.data.code !== 0) throw Error(response.data.msg);
      if (!cancelled) setMetadata(response.data.data);
    }).catch(err => { if (!cancelled) setError(err.response?.data?.msg || err.message || '字段加载失败'); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, workflowId, category, requestedVersion, retry]);
  const fields: Field[] = metadata?.fields || [];
  const update = (index: number, patch: Partial<TicketFieldFilter>) => onChange(value.map((condition, current) => current === index ? { ...condition, ...patch } : condition));
  const invalid = value.some(condition => !fields.some(field => field.id === condition.fieldId) || (!['empty', 'not_empty'].includes(condition.operator) &&
    (Array.isArray(condition.value) ? !condition.value.length || condition.value.some(part => part === '' || part === null) : condition.value === '' || condition.value === null || condition.value === undefined)));
  return <Box sx={{ mt: 2 }}>
    <Tooltip title={workflowId ? '按所选工作流的表单字段进一步筛选' : '请先选择工作流'}><span><Button variant="outlined" disabled={!workflowId} onClick={() => setOpen(previous => !previous)} endIcon={open ? <ExpandLess /> : <ExpandMore />}>表单字段筛选{value.length ? `（${value.length}）` : ''}</Button></span></Tooltip>
    <Collapse in={open}><Paper variant="outlined" sx={{ p: 2, mt: 1.5 }}><Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">从表单中文字段名中选择条件；多条条件需要同时满足。仅列出当前权限下可检索的字段，敏感、联动隐藏及复杂字段不参与检索。</Typography>
      {loading && <CircularProgress size={22} aria-label="加载可检索字段" />}
      {error && <Alert severity="warning" action={<Button onClick={() => setRetry(previous => previous + 1)}>重试</Button>}>{error}</Alert>}
      {!!metadata?.versions?.length && <TextField select size="small" label="字段所属表单版本" value={requestedVersion || metadata.versionId || ''} disabled={loading}
        helperText="条件只匹配该版本工单；可切换版本查看不同表单。日期时间按系统时区解释。" onChange={event => { setRequestedVersion(event.target.value); onClear(); }} sx={{ maxWidth: 360 }}>
        {metadata.versions.map((version: any) => <MenuItem key={version.id} value={version.id}>{version.name}</MenuItem>)}
      </TextField>}
      {!loading && metadata && !fields.length && <Alert severity="info">当前工作流在此范围内暂无可检索字段或工单。</Alert>}
      {value.map((condition, index) => {
        const field = fields.find(item => item.id === condition.fieldId);
        return <Box key={index} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(180px, 3fr) minmax(150px, 2fr) minmax(240px, 5fr) 40px' }, gap: 1.5, alignItems: 'center' }}>
          <Autocomplete size="small" options={fields} value={field || null} loading={loading} disabled={loading} isOptionEqualToValue={(a, b) => a.id === b.id}
            getOptionLabel={option => option.name} noOptionsText="暂无可检索字段" onChange={(_, selected) => {
              update(index, selected ? { fieldId: selected.id, operator: selected.operators[0], value: adapt(selected.operators[0]) } : { fieldId: '', operator: '', value: '' });
            }} renderOption={(props, option) => <li {...props}><Box><Typography variant="body2">{option.name}</Typography><Typography variant="caption" color="text.secondary">{typeLabels[option.type] || option.type}</Typography></Box></li>}
            renderInput={params => <TextField {...params} label="表单字段" placeholder="如：虚机类型，输入名称查找" />} />
          <TextField select size="small" label="判断方式" disabled={!field || loading} value={field ? condition.operator : ''} onChange={event => update(index, { operator: event.target.value, value: adapt(event.target.value, condition.value) })}>
            {(field?.operators || []).map(operator => <MenuItem key={operator} value={operator}>{operatorLabels[operator] || operator}</MenuItem>)}
          </TextField>
          {field ? <FilterValue field={field} condition={condition} onChange={next => update(index, { value: next })} /> : <Typography variant="body2" color="text.secondary">先选择要检索的字段</Typography>}
          <IconButton aria-label={`删除条件${index + 1}`} onClick={() => onChange(value.filter((_, current) => current !== index))}><DeleteOutline /></IconButton>
        </Box>;
      })}
      <Stack direction="row" spacing={1} flexWrap="wrap" alignItems="center">
        <Button startIcon={<Add />} disabled={loading || !fields.length || value.length >= 10} onClick={() => onChange([...value, { fieldId: '', operator: '', value: '' }])}>添加筛选条件</Button>
        <Button variant="contained" disabled={loading || invalid || !!error} onClick={onApply}>应用筛选</Button>
        <Button onClick={onClear}>清空字段条件</Button>
        {!!value.length && <Chip size="small" label={`${value.length} 条条件（并且）`} />}
      </Stack>
    </Stack></Paper></Collapse>
  </Box>;
}
