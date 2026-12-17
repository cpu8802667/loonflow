import { IRoleResEntity } from '@/types/role';
import { Delete as DeleteIcon, Edit as EditIcon } from '@mui/icons-material';
import GroupIcon from '@mui/icons-material/Group';
import { Alert, Box, Button, Card, CardHeader, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Paper, Tab, Tabs, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField } from '@mui/material';
import Grid from '@mui/material/Grid2';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useSnackbar from '../../../hooks/useSnackbar';
import { deleteRole, getRoleList } from '../../../services/role';
import RoleDialog from './RoleDialog';
import RoleMember from './RoleMember';




export function Role() {
    const { t } = useTranslation();
    const [roleDatas, setRoleDatas] = useState<IRoleResEntity[]>([]);
    const [roleKind, setRoleKind] = useState<'menu' | 'ticket'>('menu');
    const [roleLoading, setRoleLoading] = useState<boolean>(false);
    const [searchKey, setSearchKey] = useState<string>('');
    const [page, setPage] = useState<number>(0);
    const [perPage, setPerPage] = useState<number>(10);
    const [openedRoleId, setOpenedRoleId] = useState('');
    const [total, setTotal] = useState<number>(0);
    const [openRole, setOpenRole] = useState<boolean>(false);
    const [openDeleteConfirm, setOpenDeleteConfirm] = useState<boolean>(false);
    const [deleteRoleId, setDeleteRoleId] = useState('');
    const [openRoleMember, setOpenRoleMember] = useState<boolean>(false);
    const [selectedRoleId, setSelectedRoleId] = useState('');
    const [selectedRoleName, setSelectedRoleName] = useState('');
    const { showMessage } = useSnackbar();

    const fetchRoleList = useCallback(async () => {
        try {
            setRoleLoading(true);
            const res = await getRoleList(searchKey, page, perPage, roleKind);
            if (res.code !== 0) throw new Error(res.msg);
            setRoleDatas(res.data.roleList);
            setTotal(res.data.total)
        } catch (error: any) {
            showMessage(error.message, 'error');
        } finally {
            setRoleLoading(false);
        }
    }, [searchKey, page, perPage, showMessage, roleKind]);

    useEffect(() => {
        fetchRoleList();
    }, [searchKey, page, perPage, fetchRoleList]);

    const handleConfirmDelete = async () => {
        try {
            const result = await deleteRole(deleteRoleId);
            if (result.code !== 0) throw new Error(result.msg);
            showMessage(t('common.deleteSuccess'), 'success');
            setOpenDeleteConfirm(false);
            setDeleteRoleId('');
            fetchRoleList();
            window.dispatchEvent(new Event('menu-permissions-changed'));
        } catch (error: any) {
            showMessage(error.message, 'error');
        }
    };

    const closeDialog = () => {
        setOpenRole(false);
        setOpenedRoleId('');
        fetchRoleList();
        window.dispatchEvent(new Event('menu-permissions-changed'));
    }
    const handleOpenRole = (RoleId: string) => {
        setOpenedRoleId(RoleId)
        setOpenRole(true);
    }
    const handleDeleteClick = (roleId: string) => {
        setOpenDeleteConfirm(true);
        setDeleteRoleId(roleId);
    }

    const handleRoleMemberClick = (roleId: string, roleName: string) => {
        setSelectedRoleId(roleId);
        setSelectedRoleName(roleName);
        setOpenRoleMember(true);
    }

    return (
        <Card>
            <CardHeader title={t('role.roleList')} />
            <Tabs value={roleKind} onChange={(_, value) => { setRoleKind(value); setPage(0); setSearchKey(''); }} sx={{ mx: 2 }}>
                <Tab value="menu" label="菜单角色" /><Tab value="ticket" label="工单角色" />
            </Tabs>
            <Alert severity="info" sx={{ m: 2 }}>{roleKind === 'menu'
                ? '菜单角色控制可使用的菜单与操作；工单查看和干预的数据范围仍由工作流授权决定。普通用户无需角色即可申请、处理和查看自己相关的工单。'
                : '工单角色用于审批节点和工作流数据范围授权，不授予菜单或系统操作权限。'}</Alert>
            <Grid container spacing={4} justifyContent="left" alignItems="center" sx={{ 'marginLeft': '10px' }}>
                <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                    <TextField fullWidth value={searchKey} label={t('common.searchWithKeyword')} onChange={(e) => { setSearchKey(e.target.value); setPage(0); }} />
                </Grid>
                <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                    <Button variant="outlined" size={'large'} sx={{ width: '150px' }} onClick={() => setOpenRole(true)}>{t('common.new')}</Button>
                </Grid>
            </Grid>

            <TableContainer component={Paper} sx={{ marginTop: '10px' }}>
                {roleLoading ? (<div><CircularProgress /></div>) : (
                    <Table>
                        <TableHead>
                            <TableRow>
                                <TableCell>{t('common.name')}</TableCell>
                                <TableCell>{t('common.description')}</TableCell>
                                <TableCell>{t('common.actions')}</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {roleDatas ? roleDatas.map((roleData) => (
                                <TableRow key={roleData.id}>
                                    <TableCell>{roleData.name}</TableCell>
                                    <TableCell>{roleData.description}</TableCell>
                                    <TableCell>
                                        <Box sx={{ display: 'flex', gap: 1 }}>
                                            <Button size="small" startIcon={<EditIcon />} onClick={() => handleOpenRole(roleData.id)}>{t('common.edit')}</Button>
                                            <Button size="small" startIcon={<GroupIcon />} color="warning" onClick={() => handleRoleMemberClick(roleData.id, roleData.name)}>{t('role.roleMember')}</Button>
                                            <Button size="small" startIcon={<DeleteIcon />} color="error" onClick={() => handleDeleteClick(roleData.id)}>{t('common.delete')}</Button>
                                        </Box>
                                    </TableCell>
                                </TableRow>
                            )) : null}
                        </TableBody>
                    </Table>)}
            </TableContainer>
            <TablePagination
                rowsPerPageOptions={[10, 25, 100]}
                component="div"
                count={total}
                rowsPerPage={perPage}
                page={page}
                onPageChange={(_e, newPage) => { setPage(newPage) }}
                onRowsPerPageChange={(e) => {
                    setPage(0);
                    setPerPage(parseInt(e.target.value, 10))
                }}
            />
            <RoleDialog open={openRole} roleId={openedRoleId} kind={roleKind} onClose={() => closeDialog()} />
            <RoleMember
                open={openRoleMember}
                roleId={selectedRoleId}
                roleName={selectedRoleName}
                onClose={() => { setOpenRoleMember(false); window.dispatchEvent(new Event('menu-permissions-changed')); }}
            />
            <Dialog open={openDeleteConfirm} onClose={() => setOpenDeleteConfirm(false)}>
                <DialogTitle>{t('common.confirm')}</DialogTitle>
                <DialogContent>
                    <p>{t('common.wantDeleteRecord')}</p>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setOpenDeleteConfirm(false)} color="primary">
                        {t('common.cancel')}
                    </Button>
                    <Button onClick={() => handleConfirmDelete()} color="error">
                        {t('common.confirm')}
                    </Button>
                </DialogActions>

            </Dialog>
        </Card>
    )
}

export default Role;
