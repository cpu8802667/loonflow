import { Add, ArrowUpward, DeleteOutline } from '@mui/icons-material';
import { Alert, Box, Button, Checkbox, FormControlLabel, IconButton, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { InlineColumn } from '../../../formFields/InlineTableField';
const key = () => `c_${Math.random().toString(36).slice(2, 12)}`;
export default function InlineTableProperties({ columns, onChange, selectedKey, overviewOnly = false }: { columns: InlineColumn[]; onChange: (columns: InlineColumn[]) => void; selectedKey?: string; overviewOnly?: boolean }) {
  const businessColumns = columns.filter(col => !['externaldata', 'file'].includes(col.type));
  const allRequired = businessColumns.length > 0 && businessColumns.every(col => col.required);
  const someRequired = businessColumns.some(col => col.required);
  const update = (index: number, patch: Partial<InlineColumn>) => onChange(columns.map((col, i) => i === index ? { ...col, ...patch } : col));
  return <Stack spacing={1.5}>
    {!selectedKey && <Alert severity="info">从左侧组件库拖入列，点击首行模板中的列配置属性。设计时只定义列；数据行在工单填写时增删。</Alert>}
    {!selectedKey && <Box>
      <FormControlLabel label="所有业务列必填" control={<Checkbox checked={allRequired}
        indeterminate={someRequired && !allRequired} disabled={!businessColumns.length}
        onChange={(_, checked) => onChange(columns.map(col => ['externaldata', 'file'].includes(col.type) ? col : { ...col, required: checked }))} />} />
      <Typography variant="caption" color="text.secondary" display="block">快捷设置所有人工填写列；仍可单独调整。整表必填仅要求至少一行，非必填可不添加行；已添加行按列规则校验，外部数据源列由系统获取。</Typography>
    </Box>}
    {!overviewOnly && columns.map((col, index) => selectedKey && col.key !== selectedKey ? null : <Paper key={col.key} variant="outlined" sx={{ p: 1.5 }}><Stack spacing={1.5}>
      <Box sx={{ display: 'flex', alignItems: 'center' }}><Typography variant="subtitle2" sx={{ flex: 1 }}>第 {index + 1} 列</Typography>
        <IconButton size="small" disabled={index === 0} aria-label={`上移第${index + 1}列`} onClick={() => { const next = [...columns]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; onChange(next); }}><ArrowUpward fontSize="small" /></IconButton>
        <IconButton size="small" color="error" aria-label={`删除第${index + 1}列`} onClick={() => onChange(columns.filter((_, i) => i !== index))}><DeleteOutline fontSize="small" /></IconButton></Box>
      <TextField label="列名称" size="small" value={col.name} onChange={event => update(index, { name: event.target.value })} inputProps={{ maxLength: 50 }} />
      <TextField label="列类型" select size="small" value={col.type} onChange={event => update(index, { type: event.target.value as InlineColumn['type'], required: event.target.value === 'externaldata' ? false : col.type === 'externaldata' ? allRequired : !!col.required, options: col.options || [{ key: key(), label: '选项1' }] })}>
        {col.type === 'file' && <MenuItem disabled value="file">历史附件（仅保留下载）</MenuItem>}
        {Object.entries({ text: '单行文本', textarea: '短多行文本', number: '数字', select: '下拉选择', radio: '单选框', checkbox: '复选框', user: '用户', department: '部门', date: '日期', time: '时间', datetime: '日期时间', externaldata: '外部数据源' }).map(([value, name]) => <MenuItem key={value} value={value}>{name}</MenuItem>)}
      </TextField>
      {!['externaldata', 'file'].includes(col.type) && <FormControlLabel control={<Checkbox checked={!!col.required} onChange={(_, checked) => update(index, { required: checked })} />} label="必填" />}
      {['select', 'user', 'department'].includes(col.type) && <FormControlLabel label="允许多选" control={<Checkbox checked={!!col.multiple} onChange={(_, checked) => update(index, { multiple: checked })} />} />}
      {col.type === 'file' && <Alert severity="info">内联表已停用附件列。已有文件仅保留下载，建议删除此列并改用普通表单附件字段。</Alert>}
      {['select', 'radio', 'checkbox'].includes(col.type) && <TextField multiline minRows={2} size="small" label="选项（一行一个）" value={(col.options || []).map(item => item.label).join('\n')}
        onChange={event => update(index, { options: event.target.value.split('\n').map((label, i) => ({ key: col.options?.[i]?.key || key(), label })) })} />}
      {col.type === 'externaldata' && <>
        <TextField label="数据源URL" size="small" value={col.dataSourceUrl || ''} onChange={event => update(index, { dataSourceUrl: event.target.value })} />
        <TextField label="数据源Token" type="password" size="small" value={col.dataSourceToken || ''} onChange={event => update(index, { dataSourceToken: event.target.value })} />
        <Typography variant="caption" color="text.secondary">响应格式：code=0，data.value为单元格值；请求包含_inline_table.row当前行数据。含数据源时最多20行。</Typography>
      </>}
    </Stack></Paper>)}
    {!selectedKey && !overviewOnly && <Button size="small" startIcon={<Add />} disabled={columns.length >= 20} onClick={() => onChange([...columns, { key: key(), name: `列${columns.length + 1}`, type: 'text', required: allRequired }])}>添加列</Button>}
  </Stack>;
}
