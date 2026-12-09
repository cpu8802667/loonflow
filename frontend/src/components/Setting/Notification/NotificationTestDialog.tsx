import { useState } from 'react';
import { Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, TextField, Typography } from '@mui/material';
import { testNotification } from '../../../services/notification';
export default function NotificationTestDialog({ id, close }: { id: string; close: () => void }) {
  const [receiver, setReceiver] = useState('');
  const [preview, setPreview] = useState<any>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState(false);
  const perform = async (mode: 'preview' | 'send') => {
    setBusy(true); setMessage('');
    try { const res = await testNotification(id, { mode, receiver, confirmed, confirmationToken: preview?.confirmationToken });
      setMessage(res.msg || '操作完成');
      if (res.code === 0) { if (mode === 'preview') { setPreview(res.data); setConfirmed(false); } else setSent(true); }
      else if (mode === 'send') { setPreview(undefined); setConfirmed(false); }
    } catch { setMessage('请求失败，真实发送的结果可能未知，请先检查客户端后再决定是否重试'); setPreview(undefined); }
    finally { setBusy(false); }
  };
  return <Dialog open onClose={busy ? undefined : close} fullWidth maxWidth="sm" aria-labelledby="notification-test-title">
    <DialogTitle id="notification-test-title">测试企业应用通知</DialogTitle><DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
      <Alert severity="info">预览不访问消息平台、不发送消息。测试仅支持单个明确接收人，请勿填写全员或群组。</Alert>
      <TextField required label="接收人平台ID / 飞书邮箱" value={receiver} onChange={event => { setReceiver(event.target.value.trim()); setPreview(undefined); setConfirmed(false); setSent(false); }} />
      {message && <Alert severity={sent ? 'success' : 'info'}>{message}</Alert>}
      {preview && <>
        <Typography>应用：{preview.channelName}（{preview.platform}）</Typography>
        <Typography sx={{ overflowWrap: 'anywhere' }}>应用标识：{preview.appId}{preview.agentId ? ` / AgentId ${preview.agentId}` : ''}</Typography>
        <Typography>接收人：{preview.receiver}</Typography><Typography>发送次数：1 条</Typography>
        <Typography sx={{ p: 2, bgcolor: '#f6f8fa', borderRadius: 1 }}>{preview.text}</Typography>
        {!preview.liveTestEnabled && <Alert severity="warning">当前服务器仅允许预览。确认测试范围后，管理员可通过 NOTIFICATION_LIVE_TEST_ENABLED=true 开启真实测试。</Alert>}
        <FormControlLabel control={<Checkbox checked={confirmed} onChange={(_, checked) => setConfirmed(checked)} />} label="已核对应用、接收人、内容，确认仅发送1条测试消息" />
      </>}
    </DialogContent><DialogActions sx={{ px: 3, pb: 3 }}><Button disabled={busy} onClick={close}>关闭</Button><Button disabled={busy || !receiver} onClick={() => perform('preview')}>预览测试</Button>
      <Button variant="contained" disabled={busy || !preview?.liveTestEnabled || !confirmed || sent} onClick={() => perform('send')}>确认发送1条</Button></DialogActions>
  </Dialog>;
}
