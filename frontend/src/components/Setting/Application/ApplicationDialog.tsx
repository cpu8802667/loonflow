import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControl, FormControlLabel, FormLabel, InputAdornment, Radio, RadioGroup, TextField, Tooltip } from '@mui/material';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSelector } from 'react-redux';
import useSnackbar from '../../../hooks/useSnackbar';
import { addApplication, updateApplication, getApplicationDetail } from '../../../services/application';


interface ApplicationDetailProps {
  open: boolean
  onClose: () => void
  onSaved?: () => void
  applicationId?: string
}

const ApplicationDialog = ({ open, onClose, onSaved, applicationId }: ApplicationDetailProps) => {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState('workflow_admin');
  const isSuperadmin = useSelector((state: any) => state.auth.user?.type === 'admin');
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(false);
  const { showMessage } = useSnackbar();


  const submitting = useRef(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(false);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setName(''); setDescription(''); setToken(''); setType('workflow_admin'); setDetailError(false);
    setDetailLoading(!!applicationId);
    if (applicationId) getApplicationDetail(applicationId).then(result => {
      if (cancelled) return;
      if (result.code !== 0) throw Error(result.msg || '加载应用详情失败');
      const info = result.data.applicationInfo;
      setName(info.name); setDescription(info.description || ''); setToken(info.token); setType(info.type);
    }).catch(error => { if (!cancelled) { setDetailError(true); showMessage(error.message || '加载应用详情失败', 'error'); } })
      .finally(() => { if (!cancelled) setDetailLoading(false); });
    return () => { cancelled = true; };
  }, [open, applicationId, showMessage]);

  const handelSubmit = async () => {
    if (submitting.current || detailLoading || detailError) return;
    if (!name.trim()) { showMessage('请输入应用名称', 'error'); return; }
    submitting.current = true;
    try {
      setLoading(true);
      const result = applicationId ? await updateApplication(applicationId, name.trim(), description, type) : await addApplication(name.trim(), description, type);
      if (result.code !== 0) {
        showMessage(result.msg, 'error');
      } else {
        showMessage(applicationId ? '应用修改成功' : '应用创建成功', 'success');
        setName('');
        setDescription('');
        setToken('');
        onSaved?.();
        onClose();
      }
    } catch (error: any) {
      showMessage(error.response?.data?.msg || error.message || '保存失败，请重试', 'error');
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  }

  return (
    <Dialog open={open} onClose={loading ? undefined : onClose}>
      <DialogTitle>{applicationId ? t('common.edit') : t('common.new')}</DialogTitle>
      <DialogContent>
        <TextField
          label="名称"
          value={name}
          required
          fullWidth
          margin="normal"
          onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
            setName(event.target.value);
          }}

        />
        <TextField
          label="Description"
          value={description}
          fullWidth
          margin="normal"
          onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
            setDescription(event.target.value);
          }}
        />
        {applicationId ? <TextField
          label="token"
          type="password"
          disabled
          value={token}
          fullWidth
          margin="normal"
          slotProps={{
            input: {
              endAdornment: <InputAdornment position="end"><Button onClick={() => {
                navigator.clipboard.writeText(token).then(() => {
                  showMessage(t('settings.application.tokenCopied'), 'success');
                });
              }}>COPY</Button></InputAdornment>,
            },
          }}
        /> : null}

        {/* <Button variant="contained" color="primary">
        Copy
      </Button> */}
        <FormControl component="fieldset" required margin="normal">
          <FormLabel component="legend" sx={{ display: 'flex', alignItems: 'center' }}>
            <Box display="flex" alignItems="center" justifyContent="center">
              {t('common.type')}<Tooltip title={t('setting.application.appTypeDescription')}><HelpOutlineIcon /></Tooltip>
            </Box>
          </FormLabel>
          <RadioGroup
            aria-label="option"
            name="option"
            value={type}
            row
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
              setType(event.target.value);
            }}
          // value={formData.option}
          // onChange={handleRadioChange}
          >
            {isSuperadmin && <FormControlLabel value="admin" control={<Radio />} label={t('common.admin')} />}
            <FormControlLabel value="workflow_admin" control={<Radio />} label={t('common.workflow_admin')} />
          </RadioGroup>
        </FormControl>
      </DialogContent>
      <DialogActions>
        <Button autoFocus onClick={onClose} disabled={loading}>
          {t('common.cancel')}
        </Button>
        <Button onClick={() => handelSubmit()} disabled={loading || detailLoading || detailError || !name.trim()}>{t('common.save')}</Button>
      </DialogActions>
    </Dialog>
  )
}

export default ApplicationDialog;
