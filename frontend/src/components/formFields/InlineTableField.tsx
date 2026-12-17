import { useRef, useState } from 'react';
import { Add, DeleteOutline, Refresh } from '@mui/icons-material';
import { Alert, Box, Button, Checkbox, FormControlLabel, FormGroup, IconButton, MenuItem, Radio, RadioGroup, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { resolveInlineTableRow } from '../../services/ticket';
import RemoteUserPicker from '../commonComponents/RemoteUserPicker';
import DepartmentField from './DepartmentField';
import FileField from './FileField';

export interface InlineColumn {
  key: string; name: string; type: 'text' | 'textarea' | 'number' | 'select' | 'radio' | 'checkbox' | 'user' | 'department' | 'file' | 'date' | 'time' | 'datetime' | 'externaldata';
  required?: boolean; options?: { key: string; label: string }[]; dataSourceUrl?: string; dataSourceToken?: string;
  multiple?: boolean; maxFiles?: number;
}
export interface InlineRow { id: string; cells: { columnKey: string; value: any }[] }
export interface InlineValue { rows: InlineRow[] }
const uid = () => `r_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
export default function InlineTableField({ value, columns, maxRows = 100, readonly = false, onChange, context }: {
  value: InlineValue; columns: InlineColumn[]; maxRows?: number; readonly?: boolean; onChange: (value: InlineValue) => void;
  context?: { workflowId?: string; versionId?: string; ticketId?: string; fieldKey: string };
}) {
  const rows = Array.isArray(value?.rows) ? value.rows : [];
  const latest = useRef(rows); latest.current = rows;
  const change = useRef(onChange); change.current = onChange;
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const external = columns.some(col => col.type === 'externaldata');
  const limit = Math.min(maxRows || 100, external ? 20 : 200);
  const update = (rowId: string, key: string, newValue: any) => change.current({ rows: latest.current.map(row => row.id !== rowId ? row : {
    ...row, cells: columns.map(col => ({ columnKey: col.key, value: col.key === key ? newValue : row.cells.find(cell => cell.columnKey === col.key)?.value ?? '' })),
  }) });
  const refresh = async (row: InlineRow) => {
    if (!context?.workflowId || !context.versionId) { setError('设计预览不调用外部接口，请保存流程后在工单中验证'); return; }
    setBusy(row.id); setError('');
    try {
      const result = await resolveInlineTableRow({ ...context, row });
      if (result.code !== 0) { setError(result.msg || '外部数据加载失败'); return; }
      change.current({ rows: latest.current.map(item => item.id === row.id ? result.data.row : item) });
    } catch { setError('外部数据加载失败，请重试'); }
    finally { setBusy(''); }
  };
  return <Box sx={{ width: '100%', minWidth: 0 }}>
    {error && <Alert severity="warning" sx={{ mb: 1 }} onClose={() => setError('')}>{error}</Alert>}
    <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, maxHeight: 520 }}>
      <Table size="small" stickyHeader sx={{ minWidth: Math.max(480, columns.length * 170) }}>
        <TableHead><TableRow><TableCell sx={{ width: 45, whiteSpace: 'nowrap' }}>序号</TableCell>{columns.map(col => <TableCell key={col.key} sx={{ minWidth: 160, bgcolor: '#f5f7fa', whiteSpace: 'nowrap' }}>
          {col.required && !['externaldata', 'file'].includes(col.type) && <Box component="span" sx={{ color: 'error.main', mr: 0.5 }}>*</Box>}{col.name}
        </TableCell>)}{!readonly && <TableCell sx={{ width: external ? 100 : 50 }}>操作</TableCell>}</TableRow></TableHead>
        <TableBody>{rows.map((row, index) => <TableRow key={row.id}>
          <TableCell>{index + 1}</TableCell>{columns.map(col => {
            const cell = row.cells?.find(item => item.columnKey === col.key)?.value ?? '';
            const label = `第${index + 1}行 ${col.name}`;
            const ids = Array.isArray(cell) ? cell : typeof cell === 'string' ? cell.split(',').filter(Boolean) : [];
            if (col.type === 'user') return <TableCell key={col.key} sx={{ minWidth: 250 }}><RemoteUserPicker label={label} ids={ids} multiple={!!col.multiple}
              readOnly={readonly} disabled={!!busy} onChange={value => update(row.id, col.key, value)} /></TableCell>;
            if (col.type === 'department') return <TableCell key={col.key} sx={{ minWidth: 250 }}><Box sx={{ pointerEvents: busy ? 'none' : undefined }}>
              <DepartmentField value={ids.join(',')} props={{ multiple: !!col.multiple }} mode={readonly ? 'view' : 'edit'} onChange={value => update(row.id, col.key, value ? value.split(',') : [])} />
            </Box></TableCell>;
            if (col.type === 'file') {
              const files = Array.isArray(cell) ? cell.map(item => ({ file_name: item.file_name ?? item.fileName, file_path: item.file_path ?? item.filePath })) : [];
              return <TableCell key={col.key} sx={{ minWidth: 260 }}><Box sx={{ pointerEvents: busy ? 'none' : undefined }}>
                <FileField value={files} fieldRequired={false} mode="view" props={{}}
                  ticketId={context?.ticketId} onChange={value => update(row.id, col.key, value)} />
              </Box></TableCell>;
            }
            if (readonly || col.type === 'externaldata') {
              const option = col.options?.find(item => item.key === cell);
              return <TableCell key={col.key} sx={{ maxWidth: 280, overflowWrap: 'anywhere' }}><Typography variant="body2">{
                ['select', 'radio', 'checkbox'].includes(col.type) ? (Array.isArray(cell) ? cell.map(key => col.options?.find(item => item.key === key)?.label).filter(Boolean).join('、') : option?.label) || '—' : cell === '' || cell === null ? '—' : typeof cell === 'object' ? JSON.stringify(cell) : String(cell)
              }</Typography></TableCell>;
            }
            if (col.type === 'checkbox') return <TableCell key={col.key}><FormGroup row aria-label={label} sx={{ minWidth: 200, maxHeight: 150, overflowY: 'auto' }}>
              {(col.options || []).map(option => <FormControlLabel key={option.key} label={option.label} control={<Checkbox size="small" disabled={!!busy}
                checked={ids.includes(option.key)} onChange={(_, checked) => update(row.id, col.key, checked ? [...ids, option.key] : ids.filter(id => id !== option.key))} />} />)}
            </FormGroup></TableCell>;
            if (col.type === 'radio') return <TableCell key={col.key}><RadioGroup row aria-label={label} value={cell} onChange={event => update(row.id, col.key, event.target.value)} sx={{ minWidth: 200, maxHeight: 150, overflowY: 'auto' }}>
              {(col.options || []).map(option => <FormControlLabel key={option.key} value={option.key} label={option.label} control={<Radio disabled={!!busy} size="small" />} />)}
            </RadioGroup></TableCell>;
            return <TableCell key={col.key} sx={{ p: 1 }}><TextField fullWidth size="small" disabled={!!busy}
              multiline={col.type === 'textarea'} minRows={col.type === 'textarea' ? 2 : undefined} maxRows={col.type === 'textarea' ? 4 : undefined}
              select={col.type === 'select'} type={col.type === 'datetime' ? 'datetime-local' : ['number', 'date', 'time'].includes(col.type) ? col.type : 'text'}
              SelectProps={col.type === 'select' ? { multiple: !!col.multiple } : undefined}
              value={col.type === 'select' && col.multiple ? ids : cell} onChange={event => update(row.id, col.key, event.target.value)}
              inputProps={{ 'aria-label': label, maxLength: 2000, step: col.type === 'number' ? 'any' : undefined }}>
              {col.type === 'select' && [...(col.multiple ? [] : [<MenuItem key="empty" value="">请选择</MenuItem>]), ...(col.options || []).map(item => <MenuItem key={item.key} value={item.key}>{item.label}</MenuItem>)]}
            </TextField></TableCell>;
          })}{!readonly && <TableCell sx={{ whiteSpace: 'nowrap' }}>
            {index > 0 && <Button size="small" disabled={!!busy} aria-label={`第${index + 1}行同首行`} onClick={() => onChange({ rows: rows.map(item => item.id !== row.id ? item : {
                ...item, cells: columns.map(col => ({ columnKey: col.key, value: col.type === 'externaldata' ? null : col.type === 'file' ? item.cells.find(cell => cell.columnKey === col.key)?.value ?? [] : JSON.parse(JSON.stringify(rows[0].cells.find(cell => cell.columnKey === col.key)?.value ?? '')) })),
              }) })}>同首行</Button>}
            {external && <IconButton size="small" aria-label={`刷新第${index + 1}行外部数据`} disabled={!!busy} onClick={() => void refresh(row)}><Refresh fontSize="small" /></IconButton>}
            <IconButton color="error" size="small" aria-label={`删除第${index + 1}行`} disabled={!!busy} onClick={() => onChange({ rows: rows.filter(item => item.id !== row.id) })}><DeleteOutline fontSize="small" /></IconButton>
          </TableCell>}</TableRow>)}
          {!rows.length && <TableRow><TableCell align="center" colSpan={columns.length + 2} sx={{ py: 3, color: 'text.secondary' }}>暂无明细{!readonly && '，请添加行'}</TableCell></TableRow>}
        </TableBody>
      </Table>
    </TableContainer>
    {!readonly && <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mt: 1 }}>
      <Button size="small" variant="outlined" startIcon={<Add />} disabled={rows.length >= limit || !!busy}
        onClick={() => onChange({ rows: [...rows, { id: uid(), cells: columns.map(col => ({ columnKey: col.key, value: '' })) }] })}>添加行</Button>
      <Typography variant="caption" color="text.secondary">{rows.length} / {limit} 行{external && ' · 提交时自动更新外部数据'}</Typography>
    </Box>}
  </Box>;
}
