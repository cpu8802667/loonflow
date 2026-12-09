import { useEffect, useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Switch, TextField } from '@mui/material';
import useSnackbar from '../../../hooks/useSnackbar';
import { addNotification, getNotificationDetail, updateNotification } from '../../../services/notification';

const platformFields: Record<string, Array<[string, string, boolean?]>> = {
  hook: [['hookUrl', 'URL'], ['hookToken', 'Token', true]],
  wecom: [['wcCorpId', '企业ID（CorpId）'], ['wcAgentId', '应用AgentId'], ['wcCorpSecret', '应用Secret', true]],
  feishu: [['fsAppId', '应用App ID'], ['fsAppSecret', '应用App Secret', true]],
  dingtalk: [['dtAppKey', '应用AppKey'], ['dtAgentId', '应用AgentId'], ['dtAppSecret', '应用AppSecret', true]],
};
export default function NotificationDialog({ open, onClose, notificationId }: { open: boolean; onClose: () => void; notificationId?: string }) {
  const [form, setForm] = useState({ name: '', description: '', type: 'hook' });
  const [extra, setExtra] = useState<Record<string, any>>({ enabled: false, fsReceiveIdType: 'email' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const { showMessage } = useSnackbar();
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setForm({ name: '', description: '', type: 'hook' }); setExtra({ enabled: false, fsReceiveIdType: 'email' }); setError('');
    if (notificationId) { setLoading(true); getNotificationDetail(notificationId).then(res => {
      if (cancelled) return;
      if (res.code !== 0) { setError(res.msg || '通知配置加载失败'); return; }
      const value = res.data.notificationInfo;
      setForm({ name: value.name, description: value.description || '', type: value.type });
      setExtra({ enabled: false, fsReceiveIdType: 'email', ...value.extra });
    }).catch(() => { if (!cancelled) setError('通知配置加载失败'); }).finally(() => { if (!cancelled) setLoading(false); }); }
    return () => { cancelled = true; };
  }, [open, notificationId]);
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); if (loading) return;
    setLoading(true); setError('');
    try {
      const activeKeys = (platformFields[form.type] || []).map(([key]) => key);
      const config: Record<string, any> = Object.fromEntries(activeKeys.map(key => [key, extra[key] || '']));
      if (form.type !== 'hook') Object.assign(config, { enabled: !!extra.enabled, recipientMapping: extra.recipientMapping || '' });
      if (form.type === 'feishu') config.fsReceiveIdType = extra.fsReceiveIdType;
      const request = { ...form, name: form.name.trim(), extra: config };
      const res = notificationId ? await updateNotification(notificationId, request) : await addNotification(request);
      if (res.code !== 0) { setError(res.msg || '保存失败'); return; }
      showMessage('通知配置已保存', 'success'); onClose();
    } catch { setError('保存失败，请检查配置后重试'); }
    finally { setLoading(false); }
  };
  const changeExtra = (key: string, value: string) => setExtra(current => ({ ...current, [key]: value }));
  return <Dialog open={open} onClose={loading ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="notification-config-title">
    <form onSubmit={save}><DialogTitle id="notification-config-title">{notificationId ? '编辑通知' : '新建通知'}</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
        {error && <Alert severity="error">{error}</Alert>}
        <TextField required label="名称" value={form.name} inputProps={{ maxLength: 50 }} onChange={event => setForm({ ...form, name: event.target.value })} />
        <TextField label="描述（可选）" value={form.description} inputProps={{ maxLength: 200 }} onChange={event => setForm({ ...form, description: event.target.value })} />
        <TextField select required label="类型" value={form.type} onChange={event => { setForm({ ...form, type: event.target.value }); setExtra({ enabled: false, fsReceiveIdType: 'email' }); setError(''); }}>
          <MenuItem value="hook">钩子</MenuItem><MenuItem value="wecom">企业微信企业应用</MenuItem><MenuItem value="feishu">飞书企业自建应用</MenuItem><MenuItem value="dingtalk">钉钉企业内部应用</MenuItem>
        </TextField>
        {(platformFields[form.type] || []).map(([key, label, secret]) => <TextField key={key} required={!secret || !extra.secretConfigured} label={label} type={secret ? 'password' : key === 'hookUrl' ? 'url' : 'text'}
          autoComplete={secret ? 'new-password' : 'off'} value={extra[key] || ''} onChange={event => changeExtra(key, event.target.value)}
          helperText={secret && extra.secretConfigured ? '已加密保存，留空保留原Secret' : undefined} />)}
        {form.type === 'feishu' && <TextField select label="接收人标识类型" value={extra.fsReceiveIdType || 'email'} onChange={event => changeExtra('fsReceiveIdType', event.target.value)}>
          <MenuItem value="email">邮箱（系统邮箱直接匹配）</MenuItem><MenuItem value="user_id">User ID</MenuItem><MenuItem value="open_id">Open ID（此应用专属）</MenuItem>
        </TextField>}
        {form.type !== 'hook' && <>
          <TextField multiline minRows={3} label="用户映射" value={extra.recipientMapping || ''} onChange={event => changeExtra('recipientMapping', event.target.value)}
            placeholder="person@example.com=平台用户ID" helperText="每行：系统邮箱=平台用户ID。企业微信和钉钉必需；飞书使用邮箱时可不填。不同平台的ID不可混用。" />
          <Alert severity="info">应用需已发布、启用消息/机器人能力，接收人须在可见范围。请先保存，再用列表“测试通知”预览接收人和测试内容。</Alert>
          <FormControlLabel control={<Switch checked={!!extra.enabled} onChange={(_, enabled) => setExtra({ ...extra, enabled })} />} label="启用工单自动通知" />
          <Alert severity="warning">启用后，使用此渠道的流程会向实际处理人发送工单通知。仅联调时请先保持关闭。</Alert>
        </>}
      </DialogContent><DialogActions sx={{ px: 3, pb: 3 }}><Button disabled={loading} onClick={onClose}>取消</Button><Button disabled={loading} variant="contained" type="submit">{loading ? '处理中…' : '保存'}</Button></DialogActions>
    </form>
  </Dialog>;
}
