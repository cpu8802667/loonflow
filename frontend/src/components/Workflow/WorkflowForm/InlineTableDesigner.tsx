import { useState } from 'react';
import { Alert, Box, ButtonBase, Chip, IconButton, Tooltip, Typography } from '@mui/material';
import { DeleteOutline } from '@mui/icons-material';
import { InlineColumn } from '../../formFields/InlineTableField';
import { supportsInlineTableColumn } from './inlineTableComponents';

const labels: Record<string, string> = { text: '单行文本', textarea: '短多行文本', number: '数字', select: '下拉选择', radio: '单选框', checkbox: '复选框', user: '用户', department: '部门', file: '附件', date: '日期', time: '时间', datetime: '日期时间', externaldata: '外部数据源' };
const uid = () => `c_${Math.random().toString(36).slice(2, 12)}`;
export default function InlineTableDesigner({ tableId, columns, selectedKey, onChange, onSelect }: {
  tableId: string; columns: InlineColumn[]; selectedKey?: string;
  onChange: (columns: InlineColumn[]) => void; onSelect: (key: string) => void;
}) {
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const drop = (event: React.DragEvent, index: number) => {
    event.preventDefault(); event.stopPropagation(); setOver(false); setError('');
    try {
      const moving = event.dataTransfer.getData('application/x-loonflow-inline-column');
      if (moving) {
        const source = JSON.parse(moving);
        if (source.tableId !== tableId) { setError('请在同一个内联表内调整列顺序'); return; }
        const from = columns.findIndex(col => col.key === source.key);
        if (from < 0) return;
        const next = [...columns]; const [column] = next.splice(from, 1);
        next.splice(index > from ? index - 1 : index, 0, column);
        onChange(next); onSelect(column.key); return;
      }
      const template = JSON.parse(event.dataTransfer.getData('application/json'));
      if (template.type === 'file') { setError('附件不适合内联表，请放在普通表单字段中'); return; }
      if (template.type === 'image') { setError('图片不适合内联表，请放在普通表单字段中'); return; }
      if (!supportsInlineTableColumn(template.type)) { setError('仅支持文本、数字、选项、人员部门、日期时间和外部数据源列，不支持附件、富文本、嵌套表和系统信息'); return; }
      if (columns.length >= 20) { setError('最多配置20列'); return; }
      if (template.type === 'externaldata' && columns.filter(col => col.type === 'externaldata').length >= 3) { setError('最多配置3个外部数据源列'); return; }
      const props = template.defaultProps?.props || {};
      const business = columns.filter(col => !['externaldata', 'file'].includes(col.type));
      const column: InlineColumn = { key: uid(), name: template.componentName || labels[template.type], type: template.type,
        required: template.type !== 'externaldata' && business.length > 0 && business.every(col => col.required), multiple: !!props.multiple };
      if (['select', 'radio', 'checkbox'].includes(template.type)) column.options = (props.optionsWithKeys || [{ label: '选项1' }]).map((option: any) => ({ key: uid(), label: option.label }));
      if (template.type === 'externaldata') { column.dataSourceUrl = props.dataSourceUrl || ''; column.dataSourceToken = props.dataSourceToken || ''; }
      const next = [...columns]; next.splice(index, 0, column); onChange(next); onSelect(column.key);
    } catch { setError('请从左侧组件库拖入支持的组件'); }
  };
  return <Box onClick={event => { event.stopPropagation(); onSelect(selectedKey || ''); }}
    onDragOver={event => { event.preventDefault(); event.stopPropagation(); setOver(true); }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(false); }}
    onDrop={event => drop(event, columns.length)}
    sx={{ width: '100%', minWidth: 0, border: '1px dashed', borderColor: over ? 'primary.main' : 'divider', bgcolor: over ? 'action.hover' : 'background.paper', borderRadius: 1, p: 1.5 }}>
    <Typography variant="subtitle2">首行列模板</Typography>
    <Typography variant="caption" color="text.secondary">从左侧拖入组件生成列，点击列设置属性；拖动列可调整顺序。</Typography>
    {error && <Alert severity="warning" sx={{ mt: 1 }} onClose={() => setError('')}>{error}</Alert>}
    <Box sx={{ display: 'flex', overflowX: 'auto', gap: 1, py: 1.5, minHeight: 110 }}>
      {columns.map((col, index) => <Box key={col.key} draggable
        onDragStart={event => { event.stopPropagation(); event.dataTransfer.setData('application/x-loonflow-inline-column', JSON.stringify({ tableId, key: col.key })); }}
        onDrop={event => drop(event, index)} sx={{ minWidth: 160, flex: '1 0 160px', position: 'relative' }}>
        <ButtonBase onClick={event => { event.stopPropagation(); onSelect(col.key); }} sx={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', width: '100%', border: '1px solid', borderColor: selectedKey === col.key ? 'primary.main' : 'divider', borderRadius: 1, overflow: 'hidden' }}>
          <Box sx={{ p: 1, pr: 5, bgcolor: '#f5f7fa', textAlign: 'left' }}><Typography variant="body2" fontWeight={600}>{col.required && col.type !== 'externaldata' ? '* ' : ''}{col.name}</Typography></Box>
          <Box sx={{ p: 1.5, textAlign: 'left' }}><Chip size="small" label={labels[col.type]} /><Typography variant="caption" display="block" color="text.secondary" sx={{ mt: 1 }}>点击配置此列</Typography></Box>
        </ButtonBase>
        <Tooltip title="删除此列"><IconButton size="small" color="error" aria-label={`删除列 ${col.name}`} draggable={false}
          sx={{ position: 'absolute', top: 4, right: 4 }}
          onMouseDown={event => event.stopPropagation()}
          onDragStart={event => { event.preventDefault(); event.stopPropagation(); }}
          onClick={event => {
            event.stopPropagation();
            const next = columns.filter(item => item.key !== col.key);
            onChange(next);
            if (selectedKey === col.key) onSelect(next[index]?.key || next[index - 1]?.key || '');
          }}><DeleteOutline fontSize="small" /></IconButton></Tooltip>
      </Box>)}
      <Box onDrop={event => drop(event, columns.length)} sx={{ minWidth: 140, flex: '1 0 140px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'primary.main', border: '1px dashed', borderColor: 'divider', borderRadius: 1 }}>拖到这里添加列</Box>
    </Box>
  </Box>;
}
