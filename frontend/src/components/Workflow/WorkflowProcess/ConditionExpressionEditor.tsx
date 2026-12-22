import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import { v4 as uuidv4 } from 'uuid';
import { Alert, Autocomplete, Box, Button, FormControlLabel, IconButton, MenuItem, Paper, Stack, Switch, TextField, Typography } from '@mui/material';
import { IFormSchema } from '../../../types/workflow';
import RemoteUserPicker from '../../commonComponents/RemoteUserPicker';
import BranchOrganizationPicker from './BranchOrganizationPicker';
import { Condition, ConditionField, ConditionGroup, conditionFields, freshRule, operators } from './branchConditionModel';
export type { Condition, ConditionGroup } from './branchConditionModel';

export function ConditionValueInput({ rule, field, onChange }: { rule: Condition; field?: ConditionField; onChange: (value: any) => void }) {
  if (['is_empty', 'not_empty'].includes(rule.operator)) return null;
  const ids = Array.isArray(rule.value) ? rule.value : rule.value ? [String(rule.value)] : [];
  if (['creator', 'user'].includes(rule.fieldType)) return <RemoteUserPicker label="选择人员" ids={ids} onChange={onChange} />;
  if (['creator_department', 'department', 'creator_role'].includes(rule.fieldType)) return <BranchOrganizationPicker kind={rule.fieldType === 'creator_role' ? 'role' : 'dept'} ids={ids} onChange={onChange} />;
  if (field?.options?.length) {
    const multiple = rule.fieldType === 'checkbox' || ['in', 'not_in'].includes(rule.operator);
    return <Autocomplete<{ key: string; label: string }, boolean, false, false> multiple={multiple} size="small" options={field.options} getOptionLabel={option => option.label} isOptionEqualToValue={(a, b) => a.key === b.key}
      value={multiple ? field.options.filter(o => ids.includes(o.key)) : field.options.find(o => o.key === rule.value) || null}
      onChange={(_, value) => onChange(Array.isArray(value) ? value.map(o => o.key) : value?.key || '')} renderInput={params => <TextField {...params} label="选择比较选项" />} />;
  }
  const type = ({ number: 'number', date: 'date', time: 'time', datetime: 'datetime-local' } as Record<string, string>)[rule.fieldType] || 'text';
  if (rule.operator === 'between') return <Stack direction="row" spacing={1}>
    {[0, 1].map(index => <TextField key={index} fullWidth size="small" type={type} label={index === 0 ? '起点（包含）' : '终点（不包含）'} InputLabelProps={{ shrink: true }} inputProps={{ step: type === 'number' ? 'any' : undefined }}
      value={Array.isArray(rule.value) ? rule.value[index] || '' : ''} onChange={e => { const value = Array.isArray(rule.value) ? [...rule.value] : ['', '']; value[index] = e.target.value; onChange(value); }} />)}
  </Stack>;
  const list = ['in', 'not_in'].includes(rule.operator);
  return <TextField fullWidth size="small" label={list ? '比较值（每行一个）' : '比较值'} type={type} multiline={list} minRows={list ? 2 : undefined}
    InputLabelProps={type !== 'text' ? { shrink: true } : undefined} inputProps={{ step: type === 'number' ? 'any' : undefined }}
    value={Array.isArray(rule.value) ? rule.value.join('\n') : rule.value ?? ''} onChange={e => onChange(list ? e.target.value.split('\n') : e.target.value)} />;
}

export default function ConditionExpressionEditor({ value, onChange, formSchema, includeApplicant = true, description }: { value: ConditionGroup[] | string; onChange: (value: ConditionGroup[]) => void; formSchema: IFormSchema; includeApplicant?: boolean; description?: string }) {
  const groups = Array.isArray(value) ? value : [];
  const fields = conditionFields(formSchema).filter(field => includeApplicant || !['creator', 'creator_department', 'creator_role'].includes(field.type));
  const update = (index: number, next: ConditionGroup) => onChange(groups.map((g, i) => i === index ? next : g));
  return <Stack spacing={2}>
    <Alert severity="info">{description || '选择判断对象、判断方式和比较值即可。条件组之间满足任意一组即可进入本分支。'}</Alert>
    {!!value && !Array.isArray(value) && <Alert severity="warning">此分支使用旧表达式，请重新配置可视化条件后保存。</Alert>}
    {groups.map((group, index) => <Paper key={group.id} variant="outlined" sx={{ p: 1.5 }}>
      <Stack direction="row" alignItems="center" spacing={1} mb={2}>
        <Typography sx={{ flex: 1 }}>{index ? '或者：' : ''}条件组 {index + 1}</Typography>
        <TextField select size="small" label="组内关系" value={group.match || 'all'} onChange={e => update(index, { ...group, match: e.target.value as 'all' | 'any' })}><MenuItem value="all">全部满足（并且）</MenuItem><MenuItem value="any">任一满足（或者）</MenuItem></TextField>
        <IconButton aria-label="删除条件组" onClick={() => onChange(groups.filter((_, i) => i !== index))}><DeleteIcon /></IconButton>
      </Stack>
      <Stack spacing={2}>{group.conditions.map((rule, rowIndex) => {
        const field = fields.find(f => f.key === rule.fieldName);
        const change = (partial: Partial<Condition>) => update(index, { ...group, conditions: group.conditions.map((r, i) => i === rowIndex ? { ...r, ...partial } : r) });
        return <Box key={rule.id} sx={{ p: 1.5, bgcolor: 'grey.50', borderRadius: 1 }}>
          <Stack direction="row" spacing={1} mb={1.5} alignItems="center">
            <Autocomplete sx={{ flex: 1 }} size="small" options={fields} value={field || null} groupBy={f => ['creator', 'creator_department', 'creator_role'].includes(f.key) ? '申请人信息' : '表单字段'} getOptionLabel={f => f.label} isOptionEqualToValue={(a, b) => a.key === b.key}
              onChange={(_, f) => change({ fieldName: f?.key || '', fieldType: f?.type || 'text', operator: operators(f?.type || 'text')[0][0], value: '' })}
              renderInput={params => <TextField {...params} label="判断对象" error={!!rule.fieldName && !field} helperText={rule.fieldName && !field ? '该字段已删除，请重新选择' : undefined} />} />
            <IconButton aria-label="删除条件" onClick={() => update(index, { ...group, conditions: group.conditions.filter((_, i) => i !== rowIndex) })}><DeleteIcon fontSize="small" /></IconButton>
          </Stack>
          <Stack spacing={1.5}><TextField select fullWidth size="small" label="判断方式" value={rule.operator} onChange={e => change({ operator: e.target.value, value: '' })}>
            {operators(rule.fieldType).map(([key, label]) => <MenuItem key={key} value={key}>{label}</MenuItem>)}</TextField>
            <ConditionValueInput rule={rule} field={field} onChange={value => change({ value })} />
            {rule.fieldType === 'creator_department' && <><TextField select size="small" label="部门归属" value={rule.departmentScope || 'primary'} onChange={e => change({ departmentScope: e.target.value })}><MenuItem value="primary">主部门</MenuItem><MenuItem value="all">任一任职部门</MenuItem></TextField>
              <FormControlLabel control={<Switch checked={!!rule.includeChildren} onChange={e => change({ includeChildren: e.target.checked })} />} label="包含下级部门" /></>}
          </Stack>
        </Box>;
      })}</Stack>
      <Button startIcon={<AddIcon />} sx={{ mt: 1 }} disabled={group.conditions.length >= 30} onClick={() => update(index, { ...group, conditions: [...group.conditions, freshRule()] })}>添加条件</Button>
    </Paper>)}
    <Button variant="outlined" startIcon={<AddIcon />} disabled={groups.length >= 20} onClick={() => onChange([...groups, { id: uuidv4(), match: 'all', conditions: [freshRule()] }])}>{groups.length ? '添加另一组条件（或者）' : '添加条件组'}</Button>
  </Stack>;
}
