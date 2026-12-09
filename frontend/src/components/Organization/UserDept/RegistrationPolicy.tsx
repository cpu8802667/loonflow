import { useEffect, useState } from 'react';
import { Alert, Box, FormControlLabel, Switch, Typography } from '@mui/material';
import { getRegistrationPolicy, setRegistrationPolicy } from '../../../services/accountSelfService';
import useSnackbar from '../../../hooks/useSnackbar';
export default function RegistrationPolicy() {
  const [allowed, setAllowed] = useState(false);
  const [ready, setReady] = useState(false);
  const [mailReady, setMailReady] = useState(true);
  const [busy, setBusy] = useState(false);
  const { showMessage } = useSnackbar();
  useEffect(() => { let cancelled = false; getRegistrationPolicy().then(res => { if (!cancelled && res.code === 0) { setAllowed(res.data.allowRegistration); setMailReady(res.data.emailReady); setReady(true); } }).catch(() => {}); return () => { cancelled = true; }; }, []);
  const change = async (value: boolean) => { setBusy(true); try { const res = await setRegistrationPolicy(value); if (res.code === 0) { setAllowed(value); showMessage('注册设置已保存', 'success'); } else showMessage(res.msg, 'error'); } catch { showMessage('注册设置保存失败', 'error'); } finally { setBusy(false); } };
  return <Box sx={{ mx: 2, mb: 2, p: 2, bgcolor: '#f8fafc', border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
    <FormControlLabel control={<Switch checked={allowed} disabled={!ready || busy} onChange={(_, checked) => void change(checked)} />} label={allowed ? '允许用户自主注册' : '禁止用户自主注册'} />
    <Typography variant="caption" display="block" color="text.secondary">关闭后登录页注册入口置灰，管理员仍可新建用户。注册账号默认是普通用户。</Typography>
    {!mailReady && <Alert severity="info" sx={{ mt: 1 }}>注册与自助重置密码需先在“系统设置 → 邮件服务”配置 SMTP。</Alert>}
  </Box>;
}
