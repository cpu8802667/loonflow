import { useEffect, useState } from 'react';
import { Alert, Box, Card, CardContent, CardHeader, Chip, CircularProgress, Typography } from '@mui/material';
import { getRegistrationPolicy } from '../../../services/accountSelfService';
import MailSettings from './MailSettings';
export default function MailSettingsPage() {
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<any>();
  const [error, setError] = useState(false);
  useEffect(() => { let cancelled = false; getRegistrationPolicy().then(res => { if (!cancelled) { if (res.code === 0) setData(res.data); else setError(true); } }).catch(() => { if (!cancelled) setError(true); }); return () => { cancelled = true; }; }, [revision]);
  return <Card variant="outlined"><CardHeader title="邮件服务" subheader="配置注册和密码重置验证码使用的 SMTP 服务" />
    <CardContent>{error ? <Alert severity="error">邮件配置加载失败，或当前账号无管理权限。</Alert> : !data ? <CircularProgress /> : <>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 3 }}><Chip color={data.emailReady ? 'success' : 'default'} label={data.emailReady ? '已配置' : '未配置'} /><MailSettings onSaved={() => setRevision(value => value + 1)} /></Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '160px 1fr' }, gap: 2 }}>
        <Typography color="text.secondary">SMTP服务器</Typography><Typography>{data.smtp?.host || '未配置租户服务（如有环境变量配置则沿用）'}</Typography>
        <Typography color="text.secondary">端口 / 加密</Typography><Typography>{data.smtp?.port ? `${data.smtp.port} / ${data.smtp.security === 'ssl' ? 'SSL/TLS' : 'STARTTLS'}` : '—'}</Typography>
        <Typography color="text.secondary">SMTP账号</Typography><Typography>{data.smtp?.username || '—'}</Typography>
        <Typography color="text.secondary">发件邮箱</Typography><Typography>{data.smtp?.fromEmail || '—'}</Typography>
        <Typography color="text.secondary">密码 / 授权码</Typography><Typography>{data.smtp?.passwordConfigured ? '已加密保存' : '未设置租户密码'}</Typography>
      </Box>
      <Alert severity="info" sx={{ mt: 3 }}>注册开关仍在“组织架构 → 用户及部门”管理。SMTP密码不会在此页面显示。</Alert>
    </>}</CardContent>
  </Card>;
}
