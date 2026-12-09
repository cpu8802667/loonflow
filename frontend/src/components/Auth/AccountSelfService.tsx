import { useEffect, useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField } from '@mui/material';
import { completeAccountAction, requestAccountCode } from '../../services/accountSelfService';

export default function AccountSelfService({ mode, emailReady, close, onSuccess }: { mode: 'register' | 'reset'; emailReady: boolean; close: () => void; onSuccess: (email: string) => void }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  useEffect(() => { if (!seconds) return; const timer = window.setTimeout(() => setSeconds(value => value - 1), 1000); return () => clearTimeout(timer); }, [seconds]);
  const send = async () => {
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setNotice({ text: '请输入有效邮箱', error: true }); return; }
    setSending(true); setNotice(undefined);
    try { const res = await requestAccountCode(email.trim(), mode); setNotice({ text: res.msg, error: res.code !== 0 }); if (res.code === 0) setSeconds(60); }
    catch { setNotice({ text: '验证码发送失败，请稍后重试', error: true }); }
    finally { setSending(false); }
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); if (busy) return;
    if (password !== confirm) { setNotice({ text: '两次密码不一致', error: true }); return; }
    setBusy(true); setNotice(undefined);
    try { const res = await completeAccountAction(mode, { email: email.trim(), name: name.trim(), code, password });
      if (res.code === 0) onSuccess(email.trim()); else setNotice({ text: res.msg, error: true });
    } catch { setNotice({ text: '操作失败，请稍后重试', error: true }); }
    finally { setBusy(false); }
  };
  return <Dialog open onClose={busy ? undefined : close} fullWidth maxWidth="xs" aria-labelledby="account-self-service-title">
    <Box component="form" onSubmit={submit}>
      <DialogTitle id="account-self-service-title">{mode === 'register' ? '注册账号' : '重置密码'}</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
        {!emailReady && <Alert severity="warning">邮件服务尚未配置，请联系管理员配置 SMTP 后使用。</Alert>}
        {notice && <Alert severity={notice.error ? 'error' : 'success'}>{notice.text}</Alert>}
        {mode === 'register' && <TextField required label="姓名" value={name} onChange={event => setName(event.target.value)} inputProps={{ maxLength: 50 }} />}
        <TextField required label="邮箱" type="email" autoComplete="email" value={email} onChange={event => { setEmail(event.target.value); setCode(''); }} />
        <Box sx={{ display: 'flex', gap: 1 }}><TextField required label="邮箱验证码" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} inputProps={{ inputMode: 'numeric', pattern: '[0-9]{6}', autoComplete: 'one-time-code' }} sx={{ flex: 1 }} />
          <Button variant="outlined" disabled={!emailReady || sending || busy || seconds > 0} onClick={send}>{seconds ? `${seconds}秒后重发` : sending ? '发送中…' : '发送验证码'}</Button></Box>
        <TextField required label="新密码" type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} inputProps={{ minLength: 8 }} helperText="至少8位，避免纯数字或常见密码" />
        <TextField required label="确认密码" type="password" autoComplete="new-password" value={confirm} onChange={event => setConfirm(event.target.value)} />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 3 }}><Button disabled={busy} onClick={close}>取消</Button><Button type="submit" variant="contained" disabled={!emailReady || busy || sending}>{busy ? '处理中…' : mode === 'register' ? '注册' : '重置密码'}</Button></DialogActions>
    </Box>
  </Dialog>;
}
