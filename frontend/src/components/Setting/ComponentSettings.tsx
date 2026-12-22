import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Paper, Stack, TextField, Typography } from '@mui/material';
import apiClient from '../../services/api';

export default function ComponentSettings() {
  const [rules, setRules] = useState<any>(null), [error, setError] = useState(''), [success, setSuccess] = useState(''), [busy, setBusy] = useState(false);
  const guard = useRef(false);
  const [extensions, setExtensions] = useState<Record<string, string>>({});
  useEffect(() => {
    let cancelled = false;
    apiClient.get('/api/v1.0/manage/component_policy').then(response => {
      if (response.data.code !== 0) throw Error(response.data.msg);
      if (!cancelled) { setRules(response.data.data.rules); setExtensions(Object.fromEntries(Object.entries(response.data.data.rules).map(([kind, rule]: [string, any]) => [kind, rule.extensions.join(', ')]))); }
    }).catch(err => { if (!cancelled) setError(err.message || '参数加载失败，请刷新页面重试'); });
    return () => { cancelled = true; };
  }, []);
  const save = async () => {
    if (guard.current) return;
    guard.current = true; setBusy(true); setError(''); setSuccess('');
    try {
      const response = await apiClient.patch('/api/v1.0/manage/component_policy', { rules });
      if (response.data.code !== 0) throw Error(response.data.msg);
      setRules(response.data.data.rules); setExtensions(Object.fromEntries(Object.entries(response.data.data.rules).map(([kind, rule]: [string, any]) => [kind, rule.extensions.join(', ')]))); setSuccess('组件参数已保存，新上传文件按新规则校验');
    } catch (err: any) { setError(err.response?.data?.msg || err.message || '保存失败'); }
    finally { guard.current = false; setBusy(false); }
  };
  const update = (kind: string, key: string, value: any) => { setSuccess(''); setRules((current: any) => ({ ...current, [kind]: { ...current[kind], [key]: value } })); };
  return <Paper sx={{ p: { xs: 2, md: 3 } }}><Stack spacing={2.5}>
    <Typography variant="h5">组件参数</Typography>
    <Typography color="text.secondary">统一管理本组织附件和图片的上传规则。字段自身的大小、数量限制只能比系统设置更严格。</Typography>
    {error && <Alert severity="error">{error}</Alert>}{success && <Alert severity="success">{success}</Alert>}
    {!rules && !error && <CircularProgress size={24} />}
    {rules && <>
      {(['attachment', 'image'] as const).map(kind => <Paper key={kind} variant="outlined" sx={{ p: 2 }}><Stack spacing={2}>
        <Typography fontWeight={600}>{kind === 'image' ? '图片组件' : '附件组件'}</Typography>
        <TextField label={kind === 'image' ? '图片允许后缀' : '附件允许后缀'} value={extensions[kind] || ''} disabled={busy}
          onChange={event => { setExtensions(current => ({ ...current, [kind]: event.target.value })); update(kind, 'extensions', event.target.value.split(/[,，;；\s]+/).filter(Boolean)); }}
          helperText={kind === 'image' ? '支持 jpg、jpeg、png、gif、webp、bmp，逗号分隔。上传时校验真实图片格式。' : '逗号分隔，如 pdf, docx, xlsx, zip；不支持通配符。'} />
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
          <TextField type="number" label={`${kind === 'image' ? '图片' : '附件'}单文件大小（MB）`} value={rules[kind].maxSizeMb} disabled={busy} inputProps={{ min: 1, max: kind === 'image' ? 50 : 1024 }} onChange={event => update(kind, 'maxSizeMb', Number(event.target.value))} />
          <TextField type="number" label={`${kind === 'image' ? '图片' : '附件'}单字段最多文件数`} value={rules[kind].maxFiles} disabled={busy} inputProps={{ min: 1, max: 50 }} onChange={event => update(kind, 'maxFiles', Number(event.target.value))} />
        </Box>
      </Stack></Paper>)}
      <Alert severity="info">修改规则不删除已保存的文件。图片组件在工单详情默认预览，附件组件保留文件列表和下载方式。</Alert>
      <Button variant="contained" disabled={busy} onClick={save} sx={{ alignSelf: 'flex-start' }}>{busy ? '保存中…' : '保存设置'}</Button>
    </>}
  </Stack></Paper>;
}
