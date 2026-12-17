import { Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, Stack, Switch, TextField, Typography } from '@mui/material';
import { ArrowDownward, ArrowUpward, ExpandMore } from '@mui/icons-material';
import { Edge, Node } from '@xyflow/react';
import { useState } from 'react';
import apiClient from '../../../services/api';
import { IFormSchema } from '../../../types/workflow';
import RemoteUserPicker from '../../commonComponents/RemoteUserPicker';
import ConditionExpressionEditor, { ConditionValueInput } from './ConditionExpressionEditor';
import { Condition, conditionFields, operators } from './branchConditionModel';

export default function GatewayBranches({ nodeId, edges, nodes, formSchema, onUpdate }: {
  nodeId: string; edges: Edge[]; nodes: Node[]; formSchema: IFormSchema; onUpdate: (id: string, props: any) => void;
}) {
  const outgoing = edges.filter(edge => edge.source === nodeId).sort((a, b) => Number((a.data?.properties as any)?.priority || 0) - Number((b.data?.properties as any)?.priority || 0));
  const properties = (edge: Edge): any => edge.data?.properties || {};
  const change = (edge: Edge, partial: any) => onUpdate(edge.id, { ...properties(edge), type: 'condition', conditionVersion: 2, ...partial });
  const reorder = (index: number, offset: number) => {
    const reordered = [...outgoing]; [reordered[index], reordered[index + offset]] = [reordered[index + offset], reordered[index]];
    reordered.forEach((edge, priority) => onUpdate(edge.id, { ...properties(edge), priority }));
  };
  const [testOpen, setTestOpen] = useState(false), [creator, setCreator] = useState<string[]>([]);
  const [values, setValues] = useState<Record<string, any>>({}), [result, setResult] = useState<any>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false);
  const fields = conditionFields(formSchema);
  const destination = (edge: Edge) => (nodes.find(node => node.id === edge.target)?.data?.properties as any)?.name || '未命名节点';
  const ruleDescription = (rule: Condition) => {
    const field = fields.find(field => field.key === rule.fieldName);
    const format = (value: any) => field?.options?.find(option => option.key === value)?.label ||
      (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(String(value)) ? '选定对象' : String(value ?? ''));
    const value = Array.isArray(rule.value) ? rule.value.map(format).join(rule.operator === 'between' ? ' 至 ' : '、') : format(rule.value);
    return `${field?.label || '已删除字段'} ${operators(rule.fieldType).find(([key]) => key === rule.operator)?.[1] || rule.operator}${['is_empty', 'not_empty'].includes(rule.operator) ? '' : ` ${value}`}`;
  };
  const usedKeys = Array.from(new Set(outgoing.flatMap(edge => (properties(edge).conditionGroups || []).flatMap((group: any) => group.conditions.map((rule: Condition) => rule.fieldName))))) as string[];
  const runTest = async () => {
    setLoading(true); setError(''); setResult(null);
    try {
      const response = await apiClient.post('/api/v1.0/workflows/branch_preview', {
        branches: outgoing.map(edge => ({ id: edge.id, props: properties(edge) })), creatorId: creator[0] || '', fields: values,
      });
      if (response.data.code !== 0) throw Error(response.data.msg);
      setResult(response.data.data);
    } catch (err: any) { setError(err.message || '测试失败，请检查条件配置'); } finally { setLoading(false); }
  };
  return <Stack spacing={2}>
    <Typography variant="h6">分支条件</Typography>
    <Alert severity="info">从上往下判断，命中第一条即进入该分支；均不满足时走默认分支。请先在画布连接需要的下游节点。</Alert>
    {!outgoing.length && <Alert severity="warning">暂无分支，请从本网关连接到下游节点。</Alert>}
    {!!outgoing.length && outgoing.filter(edge => properties(edge).isDefault).length !== 1 && <Alert severity="warning">请指定一个默认分支，处理其他所有情况。</Alert>}
    {outgoing.map((edge, index) => {
      const props = properties(edge), target = nodes.find(node => node.id === edge.target);
      return <Accordion key={edge.id} disableGutters defaultExpanded={outgoing.length === 1}>
        <AccordionSummary expandIcon={<ExpandMore />}><Stack direction="row" spacing={1} alignItems="center">
          <Chip size="small" label={props.isDefault ? '默认' : index + 1} color={props.isDefault ? 'success' : 'default'} />
          <Typography>{props.name || '未命名分支'} → {(target?.data?.properties as any)?.name || '未命名节点'}</Typography>
        </Stack></AccordionSummary>
        <AccordionDetails><Stack spacing={2}>
          <TextField size="small" label="分支名称" value={props.name || ''} onChange={e => change(edge, { name: e.target.value })} placeholder="例如：数量大于5" />
          <Stack direction="row" alignItems="center"><FormControlLabel sx={{ flex: 1 }} label="设为默认分支（其他情况）" control={<Switch checked={!!props.isDefault} onChange={e => {
            if (e.target.checked) outgoing.filter(item => item.id !== edge.id && properties(item).isDefault).forEach(item => change(item, { isDefault: false }));
            change(edge, { isDefault: e.target.checked });
          }} />} />
            <IconButton aria-label="分支上移" disabled={index === 0} onClick={() => reorder(index, -1)}><ArrowUpward fontSize="small" /></IconButton>
            <IconButton aria-label="分支下移" disabled={index === outgoing.length - 1} onClick={() => reorder(index, 1)}><ArrowDownward fontSize="small" /></IconButton>
          </Stack>
          {props.isDefault ? <Alert severity="success">无需填写条件。其他分支均未命中时进入此节点。</Alert> : <ConditionExpressionEditor value={props.conditionGroups || props.conditionExpression || []} onChange={groups => change(edge, { conditionGroups: groups })} formSchema={formSchema} />}
        </Stack></AccordionDetails>
      </Accordion>;
    })}
    <Button variant="outlined" disabled={!outgoing.length} onClick={() => { setResult(null); setError(''); setTestOpen(true); }}>测试分支条件</Button>
    <Dialog open={testOpen} onClose={() => setTestOpen(false)} maxWidth="sm" fullWidth>
      <DialogTitle>测试分支条件</DialogTitle><DialogContent><Stack spacing={2}>
        <Alert severity="info">填写模拟数据，仅测试判断结果，不创建工单或发送通知。日期时间按系统时区解释。</Alert>
        <RemoteUserPicker label="模拟申请人" multiple={false} ids={creator} onChange={ids => { setCreator(ids); setResult(null); }} />
        {usedKeys.filter(key => !['creator', 'creator_department', 'creator_role'].includes(key)).map(key => {
          const field = fields.find(f => f.key === key); if (!field) return null;
          return <Box key={key}><Typography variant="body2" mb={1}>{field.label}</Typography><ConditionValueInput rule={{ id: key, fieldName: key, fieldType: field.type, operator: '==', value: values[key] ?? '' }} field={field} onChange={value => { setValues(previous => ({ ...previous, [key]: value })); setResult(null); }} /></Box>;
        })}
        {error && <Alert severity="error">{error}</Alert>}
        {result && <>
          {(() => {
            const edge = outgoing.find(edge => edge.id === result.selected);
            return edge ? <Alert severity="success"><Typography fontWeight={700}>命中第 {outgoing.indexOf(edge) + 1} 条分支：{properties(edge).name || '未命名分支'}{properties(edge).isDefault ? '（默认分支）' : ''}</Typography>
              <Typography variant="h6" sx={{ mt: 1 }}>目标节点：{destination(edge)}</Typography>
              <Typography variant="body2">{properties(edge).isDefault ? '其他条件均未命中，采用默认分支。' : '按分支顺序，选择第一条满足条件的分支。'}</Typography>
            </Alert> : <Alert severity="warning">未命中任何分支，请配置默认分支</Alert>;
          })()}
          {result.branches.map((branch: any) => {
            const edge = outgoing.find(edge => edge.id === branch.id); if (!edge) return null;
            const chosen = branch.id === result.selected;
            const configured = properties(edge).conditionGroups || [];
            return <Box key={branch.id} sx={{ p: 1.5, border: '1px solid', borderColor: chosen ? 'success.main' : 'divider', borderRadius: 1, bgcolor: chosen ? 'success.50' : undefined }}>
              <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap"><Typography fontWeight={600}>第 {outgoing.indexOf(edge) + 1} 条 · {properties(edge).name || '未命名分支'}</Typography>
                <Chip size="small" color={chosen ? 'success' : 'default'} label={chosen ? '最终选择' : branch.isDefault ? '默认分支，未使用' : branch.matched ? '满足条件，因顺序未选中' : '不满足条件'} /></Stack>
              <Typography variant="body2" color="primary" sx={{ my: 1 }}>流向目标节点：{destination(edge)}</Typography>
              {branch.isDefault && <Typography variant="body2">其他分支均不满足时使用，无需配置条件。</Typography>}
              {branch.groups.map((group: any, index: number) => <Box key={index} sx={{ mt: 1 }}><Typography variant="body2" fontWeight={600}>条件组 {index + 1}（{configured[index]?.match === 'any' ? '任一满足' : '全部满足'}）</Typography>
                {group.conditions.map((matched: boolean, i: number) => <Typography key={i} variant="body2" sx={{ mt: .5 }} color={matched ? 'success.main' : 'text.secondary'}>{matched ? '✓ 满足：' : '✗ 不满足：'}{configured[index]?.conditions[i] ? ruleDescription(configured[index].conditions[i]) : `条件 ${i + 1}`}</Typography>)}
              </Box>)}
            </Box>;
          })}
        </>}
      </Stack></DialogContent><DialogActions><Button onClick={() => setTestOpen(false)}>关闭</Button><Button variant="contained" disabled={loading} onClick={runTest}>{loading ? '测试中…' : '开始测试'}</Button></DialogActions>
    </Dialog>
  </Stack>;
}
