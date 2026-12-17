import AccountSelfService from './components/Auth/AccountSelfService';
import { AccountOptions, getAccountOptions } from './services/accountSelfService';
import './SignIn.css';
import CloseIcon from '@mui/icons-material/Close';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CssBaseline from '@mui/material/CssBaseline';
import Dialog from '@mui/material/Dialog';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import WecomQRLogin from './components/Auth/WecomQRLogin';
import useSnackbar from './hooks/useSnackbar';
import {
  getEnabledOAuthTypes,
  getWecomAuthUrl,
  getMicrosoftOidcAuthUrl,
  microsoftOidcOAuthCallback,
} from './services/auth';
import { login } from './services/authService';
import { getMyProfile } from './services/user';
import { loginState, type RootState } from './store';
import { setCookie } from './utils/cookie';
import { getJwtExpiration } from './utils/jwt';


export default function SignIn() {
  const { t, i18n } = useTranslation();
  const [accountMode, setAccountMode] = useState<'register' | 'reset' | null>(null);
  const [accountOptions, setAccountOptions] = useState<AccountOptions>({ allowRegistration: false, emailReady: false });
  useEffect(() => { const refresh = () => { getAccountOptions().then(res => { if (res.code === 0) setAccountOptions(res.data); }).catch(() => setAccountOptions({ allowRegistration: false, emailReady: false })); }; refresh(); window.addEventListener('focus', refresh); return () => window.removeEventListener('focus', refresh); }, []);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [oauthTypes, setOauthTypes] = useState<Array<{ type: string; name: string }>>([]);
  const [showWecomDialog, setShowWecomDialog] = useState(false);
  const [wecomConfig, setWecomConfig] = useState<{
    appid: string;
    agentid: string;
    redirectUri: string;
  } | null>(null);
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { showMessage } = useSnackbar();
  const currentTenantId = useSelector((state: RootState) => state.tenant?.tenantInfo?.id ?? undefined);

  useEffect(() => {
    // Load available OAuth login methods
    loadOAuthTypes();
  }, []);

  useEffect(() => {
    // Microsoft OIDC callback handling: when URL contains code and state=ms_oidc_login, automatically complete login
    const url = new URL(window.location.href);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    if (code && state === 'ms_oidc_login') {
      handleMicrosoftOidcCallback(code);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadOAuthTypes = async () => {
    try {
      const response = await getEnabledOAuthTypes();
      if (response.code === 0 && response.data) {
        // backend return auth_types, after api interceptor convert to camelCase is authTypes
        const list = response.data.authTypes ?? response.data.oauthTypes ?? [];
        setOauthTypes(Array.isArray(list) ? list : []);
      }
    } catch (error) {
      // Ignore errors, don't show OAuth login options
      console.error('Failed to load OAuth types:', error);
    }
  };

  const handleMicrosoftOidcCallback = async (code: string) => {
    try {
      const responseData = await microsoftOidcOAuthCallback(code);
      if (responseData.code === -1) {
        showMessage(responseData.msg || 'Microsoft login failed', 'error');
        return;
      }
      const token = responseData.data.jwt;
      const expiration = getJwtExpiration(token);
      setCookie('jwtToken', token, {
        sameSite: 'strict',
        expires: expiration,
      });

      dispatch(loginState(token));
      try {
        const userProfileResponse = await getMyProfile();
        if (userProfileResponse.code === 0 && userProfileResponse.data.myProfile.lang) {
          const userLang = userProfileResponse.data.myProfile.lang;
          const localStorageLang = localStorage.getItem('i18nextLng');

          if (localStorageLang !== userLang) {
            i18n.changeLanguage(userLang);
          }
        }
      } catch (profileError) {
        console.error('get userprofile fail:', profileError);
      }

      navigate('/');
    } catch (error: any) {
      showMessage(error.message || 'Microsoft OAuth login failed', 'error');
      console.error('Microsoft OAuth login fail:', error);
    }
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const responseData = await login(email, password);
      if (responseData.code === -1) {
        showMessage(responseData.msg, 'error');
        return;
      }
      const token = responseData.data.jwt;
      const expiration = getJwtExpiration(token);
      setCookie('jwtToken', token, {
        sameSite: 'strict',
        expires: expiration,
      });

      dispatch(loginState(token));
      try {
        const userProfileResponse = await getMyProfile();
        if (userProfileResponse.code === 0 && userProfileResponse.data.myProfile.lang) {
          const userLang = userProfileResponse.data.myProfile.lang;
          const localStorageLang = localStorage.getItem('i18nextLng');

          if (localStorageLang !== userLang) {
            i18n.changeLanguage(userLang);
          }
        }
      } catch (profileError) {
        console.error('get userprofile fail:', profileError);
      }

      navigate('/');
    } catch (error: any) {
      showMessage(error.message, 'error');
      console.error('login fail:', error);
    } finally {
      setSubmitting(false);
    }
  };

  const handleOAuthLogin = async (type: string) => {
    try {
      if (type === 'wecom') {
        // get wechat config and open scan login dialog
        const wecomRes = await getWecomAuthUrl(currentTenantId);
        if (wecomRes.code === 0) {
          const { appid, agentid, redirectUri } = wecomRes.data;
          if (appid && agentid && redirectUri) {
            //use scan login method
            setWecomConfig({ appid, agentid, redirectUri });
            setShowWecomDialog(true);
          } else if (wecomRes.data.authUrl) {
            // downgrade to redirect method
            window.location.href = wecomRes.data.authUrl;
          } else {
            showMessage('wechat config is incomplete', 'error');
          }
        } else {
          showMessage(wecomRes.msg || 'get auth url failed', 'error');
        }
      } else if (type === 'microsoft_oidc') {
        const msOidcRes = await getMicrosoftOidcAuthUrl(currentTenantId);
        if (msOidcRes.code === 0 && msOidcRes.data && msOidcRes.data.authUrl) {
          window.location.href = msOidcRes.data.authUrl;
        } else {
          showMessage(msOidcRes.msg || 'get Microsoft OIDC auth url failed', 'error');
        }
      } else {
        showMessage('this login method is not implemented yet', 'info');
      }
    } catch (error: any) {
      showMessage(error.message || 'OAuth login failed', 'error');
    }
  };

  const getOAuthButtonText = (type: string) => {
    const texts: Record<string, string> = {
      wecom: t('signIn.wecomLogin'),
      dingtalk: t('signIn.dingtalkLogin'),
      feishu: t('signIn.feishuLogin'),
      microsoft_oidc: t('signIn.microsoftLogin'),
    };
    return texts[type] || type;
  };

  return (
    <Box component="main" className="signin-hd-page" style={{ backgroundImage: "url('/images/login-landscape-hd.png')" }}>
      <CssBaseline />
      <h1 className="signin-sr-only">以数据之智，赴山海之远</h1>
      <section className="signin-hd-card" aria-labelledby="signin-heading">
        <header className="signin-hd-bar"><span>Aioflow 工单管理系统</span><span aria-hidden="true">×</span></header>
        <div className="signin-hd-body">
          <h2 id="signin-heading">欢迎登录</h2>
          <p className="signin-hd-subtitle">统一入口，高效处理服务请求</p>
          <form className="signin-hd-form" onSubmit={event => { event.preventDefault(); void handleSubmit(); }}>
            <input aria-label={t('signIn.emailLabel')} placeholder={t('signIn.emailLabel')}
              required type="email" name="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} />
            <input aria-label={t('signIn.passwordLabel')} placeholder={t('signIn.passwordLabel')}
              required type="password" name="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} />
            <button className="signin-hd-submit" type="submit" disabled={submitting}>
              {t(submitting ? 'signIn.loggingIn' : 'signIn.signInButton')}
            </button>
          </form>
          <div className="signin-hd-links">
            <button type="button" onClick={() => setAccountMode('reset')}>忘记密码</button>
            <button type="button" disabled={!accountOptions.allowRegistration} title={accountOptions.allowRegistration ? '注册账号' : '管理员已禁止注册'} onClick={() => setAccountMode('register')}>注册账号</button>
          </div>
          {!!oauthTypes.length && <div className="signin-hd-oauth">{oauthTypes.map(oauth =>
            <Button key={oauth.type} size="small" onClick={() => handleOAuthLogin(oauth.type)}>{getOAuthButtonText(oauth.type)}</Button>
          )}</div>}
        </div>
      </section>
      {accountMode && <AccountSelfService key={accountMode} mode={accountMode} emailReady={accountOptions.emailReady} close={() => setAccountMode(null)} onSuccess={address => { setEmail(address); setPassword(''); showMessage(accountMode === 'register' ? '注册成功，请登录' : '密码已重置，请重新登录', 'success'); setAccountMode(null); }} />}
        {/* wechat scan login dialog */}
        <Dialog
          open={showWecomDialog}
          onClose={() => setShowWecomDialog(false)}
          maxWidth="sm"
          fullWidth
        >
          <DialogTitle>
            {t('signIn.wecomScanLogin')}
            <IconButton
              aria-label="close"
              onClick={() => setShowWecomDialog(false)}
              sx={{
                position: 'absolute',
                right: 8,
                top: 8,
                color: (theme) => theme.palette.grey[500],
              }}
            >
              <CloseIcon />
            </IconButton>
          </DialogTitle>
          <DialogContent>
            {wecomConfig && (
              <WecomQRLogin
                appid={wecomConfig.appid}
                agentid={wecomConfig.agentid}
                redirectUri={wecomConfig.redirectUri}
                onClose={() => setShowWecomDialog(false)}
              />
            )}
          </DialogContent>
        </Dialog>
    </Box>
  );
}