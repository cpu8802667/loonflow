import { useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, TextField } from '@mui/material';
import { getRegistrationPolicy, setRegistrationPolicy } from '../../../services/accountSelfService';
import useSnackbar from '../../../hooks/useSnackbar';
export default function MailSettings({ onSaved }: { onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [allowed, setAllowed] = useState(false);
  const [config, setConfig] = useState({ host: '', port: 587, username: '', password: '', fromEmail: '', security: 'starttls', passwordConfigured: false });
  const { showMessage } = useSnackbar();
  const load = async () => { setBusy(true); try { const res = await getRegistrationPolicy(); if (res.code !== 0) { showMessage(res.msg, 'error'); return; }
    setAllowed(res.data.allowRegistration); setConfig({ ...res.data.smtp, port: res.data.smtp.port || 587, security: res.data.smtp.security || 'starttls', password: '' }); setOpen(true);
  } catch { showMessage('邮件配置加载失败', 'error'); } finally { setBusy(false); } };
  const save = async (event: React.FormEvent) => { event.preventDefault(); setBusy(true); try { const res = await setRegistrationPolicy(allowed, config);
    if (res.code === 0) { showMessage('邮件配置已保存', 'success'); setOpen(false); onSaved(); } else showMessage(res.msg, 'error');
  } catch { showMessage('邮件配置保存失败', 'error'); } finally { setBusy(false); } };
  return <><Button size="small" disabled={busy} onClick={load}>配置邮件服务</Button>
    <Dialog open={open} onClose={busy ? undefined : () => setOpen(false)} fullWidth maxWidth="sm" aria-labelledby="smtp-title">
      <form onSubmit={save}><DialogTitle id="smtp-title">邮件服务（SMTP）</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <Alert severity="info">用于发送注册和密码重置验证码。请填写邮箱服务商提供的SMTP参数，密码通常为邮箱授权码。</Alert>
          <TextField required label="SMTP服务器" value={config.host} onChange={event => setConfig({ ...config, host: event.target.value })} />
          <TextField required type="number" label="端口" value={config.port} inputProps={{ min: 1, max: 65535 }} onChange={event => setConfig({ ...config, port: Number(event.target.value) })} />
          <TextField select label="加密方式" value={config.security} onChange={event => setConfig({ ...config, security: event.target.value })}><MenuItem value="starttls">STARTTLS（通常587）</MenuItem><MenuItem value="ssl">SSL/TLS（通常465）</MenuItem></TextField>
          <TextField required label="SMTP账号" autoComplete="off" value={config.username} onChange={event => setConfig({ ...config, username: event.target.value })} />
          <TextField required={!config.passwordConfigured} type="password" label="密码 / 授权码" autoComplete="new-password" value={config.password} helperText={config.passwordConfigured ? '已加密保存，留空保留原密码' : '密码将加密保存，不回传明文'} onChange={event => setConfig({ ...config, password: event.target.value })} />
          <TextField required type="email" label="发件邮箱" value={config.fromEmail} onChange={event => setConfig({ ...config, fromEmail: event.target.value })} />
        </DialogContent><DialogActions sx={{ px: 3, pb: 3 }}><Button disabled={busy} onClick={() => setOpen(false)}>取消</Button><Button type="submit" variant="contained" disabled={busy}>保存配置</Button></DialogActions>
      </form>
    </Dialog>
  </>;
}
