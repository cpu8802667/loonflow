import { useEffect, useState } from 'react';
import { Alert, Checkbox, FormControlLabel, MenuItem, TextField, Typography } from '@mui/material';
import apiClient from '../../../services/api';

export default function TimingFields({ properties, onChange }: { properties: any; onChange: (key: string, value: any) => void }) {
  const [rules, setRules] = useState<any[]>([]), [error, setError] = useState('');
  useEffect(() => {
    let stopped = false;
    apiClient.get('/api/v1.0/manage/timing').then(response => {
      if (response.data.code !== 0) throw Error(response.data.msg);
      if (!stopped) setRules(response.data.data.rules);
    }).catch(() => { if (!stopped) setError('计时分类和服务方案加载失败，请刷新后重试'); });
    return () => { stopped = true; };
  }, []);
  const fixed = properties.type === 'start' ? 'application' : properties.type === 'end' ? 'end' : '';
  const category = fixed || properties.timingCategory || (['hook', 'exclusive', 'parallel'].includes(properties.type) ? 'system' : 'approval');
  return <>
    {['normal', 'common'].includes(properties.type) && <>
      <Typography variant="subtitle2">挂起权限</Typography>
      <FormControlLabel label="允许挂起" control={<Checkbox checked={properties.allowHold === true} onChange={event => onChange('allowHold', event.target.checked)} />} />
      {properties.allowHold === true && <FormControlLabel label="允许整单挂起（包含其他并行分支）" control={<Checkbox checked={properties.allowWholeHold === true} onChange={event => onChange('allowWholeHold', event.target.checked)} />} />}
      <Typography variant="caption" color="text.secondary">当前处理人或工单管理员可操作。挂起原因在服务标准配置；挂起不累计有效停留时间。修改后发布新版本生效。</Typography>
    </>}
    <Typography variant="subtitle2">业务分类与服务计时</Typography>
    <Typography variant="caption" color="text.secondary">SLA阶段目标按业务分类统计，服务承诺在“服务目录 → 服务标准”配置。</Typography>
    {error && <Alert severity="warning">{error}</Alert>}
    <TextField select fullWidth size="small" label="节点业务分类" value={category} disabled={!!fixed} onChange={event => onChange('timingCategory', event.target.value)}>
      {rules.filter(row => row.kind === 'category' && (row.enabled || row.code === category)).map(row => <MenuItem key={row.code} value={row.code}>{row.name}{!row.enabled ? '（已停用）' : ''}</MenuItem>)}
      {!rules.length && <MenuItem value={category}>{fixed === 'application' ? '申请' : fixed === 'end' ? '结束' : '审批'}</MenuItem>}
    </TextField>
    {properties.type !== 'end' && <TextField select fullWidth size="small" label={properties.type === 'start' ? '工作流默认服务方案' : '节点服务方案'} value={properties.timingPolicy || ''} onChange={event => onChange('timingPolicy', event.target.value)} helperText={properties.type === 'start' ? '未指定方案的节点继承此处配置；原始时间不扣减。' : '仅影响统计耗时，不改变审批流程。'}>
      <MenuItem value="">{properties.type === 'start' ? '默认 7×24' : '继承工作流默认方案'}</MenuItem>
      {rules.filter(row => row.kind === 'policy' && (row.enabled || row.code === properties.timingPolicy)).map(row => <MenuItem key={row.code} value={row.code}>{row.name} · v{row.revision}</MenuItem>)}
    </TextField>}
    {fixed === 'end' && <Typography variant="caption" color="text.secondary">结束节点只记录到达时间，不累计停留耗时。</Typography>}
  </>;
}
