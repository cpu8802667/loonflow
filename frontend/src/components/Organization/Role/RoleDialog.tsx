import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useSnackbar from '../../../hooks/useSnackbar';
import { addRole, getRoleDetail, updateRole } from '../../../services/role';
import { getMyMenuPermissions } from '../../../services/menuPermission';


interface RoleDialogProps {
    open: boolean;
    onClose: () => void;
    roleId?: string;
    kind?: 'menu' | 'ticket';
}

const RoleDialog = (props: RoleDialogProps) => {
    const { t } = useTranslation();
    const { open, onClose, roleId, kind = 'ticket' } = props;
    const [selected, setSelected] = useState<string[]>([]);
    const [catalog, setCatalog] = useState<{ key: string; label: string }[]>([]);
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [loading, setLoading] = useState(false);
    const { showMessage } = useSnackbar();

    const handleClose = () => {
        onClose();
    };

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setName(''); setDescription(''); setSelected([]);
        if (!roleId) { setLoading(false); return; }
        setLoading(true);
        getRoleDetail(roleId).then(result => {
            if (cancelled) return;
            if (result.code !== 0) { showMessage(result.msg || '角色加载失败', 'error'); return; }
            setName(result.data.roleInfo.name);
            setDescription(result.data.roleInfo.description);
            setSelected(result.data.roleInfo.menuPermissions || []);
        }).catch(() => { if (!cancelled) showMessage('角色加载失败', 'error'); })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    }, [roleId, open, showMessage]);
    useEffect(() => {
        if (!open || kind !== 'menu') return;
        let cancelled = false;
        getMyMenuPermissions().then(result => { if (!cancelled && result.code === 0) setCatalog(result.data.catalog); })
            .catch(() => { if (!cancelled) showMessage('菜单权限项加载失败', 'error'); });
        return () => { cancelled = true; };
    }, [open, kind, showMessage]);

    const handleSubmitRole = async () => {
        try {
            setLoading(true);
            if (!roleId) {
                const result = await addRole(name.trim(), description, kind, kind === 'menu' ? selected : []);
                if (result.code === -1) {
                    showMessage(result.msg || '角色创建失败', 'error');
                } else {
                    showMessage('角色已创建', 'success');
                    onClose();
                }
            } else {
                const result = await updateRole(roleId, name.trim(), description, kind, kind === 'menu' ? selected : []);
                if (result.code === -1) {
                    showMessage(result.msg || '角色修改失败', 'error');
                } else {
                    showMessage('角色已修改', 'success');
                    onClose();
                }

            }

        } catch (error: any) {
            showMessage(`fail to add role: ${error.message}`, 'error');
        } finally {
            setLoading(false);
        }
    }

    return (
        <Dialog open={open} onClose={handleClose}>
            <DialogTitle>
                {roleId ? t('common.edit') : t('common.new')}{kind === 'menu' ? '菜单角色' : '工单角色'}
            </DialogTitle>
            <DialogContent>
                {kind === 'menu' && <Alert severity="info">仅授予勾选的功能；不会授予超级管理员身份或强制编辑权限。</Alert>}
                <TextField
                    label={t('common.name')}
                    style={{ marginTop: '10px' }}
                    fullWidth
                    value={name}
                    onChange={(event: React.ChangeEvent<HTMLInputElement>) => { setName(event.target.value); }}
                    required />
                <TextField
                    label={t('common.description')}
                    value={description}
                    fullWidth
                    margin="normal"
                    onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
                        setDescription(event.target.value);
                    }}
                />
                {kind === 'menu' && <Box sx={{ mt: 2 }}><Typography variant="subtitle2">菜单及操作权限</Typography>
                    {catalog.map(item => <FormControlLabel key={item.key} sx={{ display: 'flex' }} label={item.label}
                        control={<Checkbox checked={selected.includes(item.key)} onChange={(_, checked) => setSelected(values => checked ? [...values, item.key] : values.filter(key => key !== item.key))} />} />)}
                </Box>}
            </DialogContent>
            <DialogActions>
                <Button autoFocus onClick={onClose}>
                    {t('common.cancel')}
                </Button>
                <Button onClick={() => handleSubmitRole()} disabled={loading || !name.trim() || (kind === 'menu' && !catalog.length)}>{t('common.save')}</Button>
            </DialogActions>
        </Dialog>
    );

}

export default RoleDialog;
