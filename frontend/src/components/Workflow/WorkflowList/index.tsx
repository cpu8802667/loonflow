import {ExportWorkflow, ImportWorkflow} from './WorkflowTransfer';
import apiClient from '../../../services/api';
import WorkflowDraftManager from './WorkflowDraftManager';
import { Button, Chip, MenuItem, Card, CardHeader, CircularProgress, Dialog, DialogContent, DialogActions, DialogTitle, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField } from '@mui/material';
import Grid from '@mui/material/Grid2';
import React, { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import useSnackbar from '../../../hooks/useSnackbar';
import { getWorkflowList, } from '../../../services/workflow';
import { IWorkflowEntity } from '../../../types/workflow';
import { formatDate } from '../../../utils/dateFormat';
import WorkflowVersion from './workflowVersion';


export function WorkflowList() {
    const { t } = useTranslation();
    const requestSequence = useRef(0);
    const [workflowDatas, setWorkflowDatas] = React.useState<IWorkflowEntity[]>([]);
    const [workflowListLoading, setWorkflowListLoading] = React.useState<boolean>(false);
    const [searchKey, setSearchKey] = React.useState<string>('')
    const [listStatus, setListStatus] = React.useState<'all' | 'published' | 'draft'>('all');
    const [total, setTotal] = React.useState<number>(0)
    const [page, setPage] = React.useState<number>(0)
    const [perPage, setPerPage] = React.useState<number>(10)
    const [openedWorkflowIdVersion, setOpenedWorkflowIdVersion] = React.useState<string>('')
    const [draftManager, setDraftManager] = React.useState<IWorkflowEntity | null>(null);
    const [toggle, setToggle] = React.useState<IWorkflowEntity | null>(null);
    const [busy, setBusy] = React.useState(false);

    useEffect(() => {
        const lastPage = Math.max(0, Math.ceil(total / perPage) - 1);
        if (page > lastPage) setPage(lastPage);
    }, [total, perPage, page]);

    const { showMessage } = useSnackbar();

    const fetchWorkflowList = useCallback(async () => {
        const requestId = ++requestSequence.current;
        try {
            setWorkflowListLoading(true);
            const res = await getWorkflowList(searchKey, page + 1, perPage, listStatus);
            if (requestId !== requestSequence.current) return;
            if (res.code === 0) {
                setWorkflowDatas(res.data.workflowInfoList);
                setTotal(res.data.total);
            } else {
                showMessage(res.msg, 'error');
            }
        } catch (error: any) {
            if (requestId === requestSequence.current) showMessage(error.message || t('workflow.draft.listFailed'), 'error');
        } finally {
            if (requestId === requestSequence.current) setWorkflowListLoading(false);
        }
    }, [searchKey, page, perPage, listStatus, showMessage, t]);

    const cancelPendingRequest = useCallback(() => { requestSequence.current++; }, []);
    useEffect(() => {
        void fetchWorkflowList();
        return cancelPendingRequest;
    }, [fetchWorkflowList, cancelPendingRequest]);

    const toggleEnabled = async () => {
        if (!toggle || busy) return;
        setBusy(true);
        try {
            const response = await apiClient.patch(`/api/v1.0/workflows/${toggle.workflowId}/lifecycle`, { isActive: toggle.isActive === false });
            if (response.data.code !== 0) throw Error(response.data.msg);
            setToggle(null); await fetchWorkflowList();
        } catch (err: any) { showMessage(err.response?.data?.msg || err.message, 'error'); } finally { setBusy(false); }
    };
    const handleWorkflowVersionClose = () => {
        setOpenedWorkflowIdVersion('');
        void fetchWorkflowList();
    }

    return (
        <Card>
            <CardHeader title={t('workflow.workflowList')} action={<><ImportWorkflow/> <Button component={Link} to="/workflow/categories" variant="outlined">工单类型管理</Button></>} />
            <Grid container spacing={4} justifyContent="left" alignItems="center" sx={{ 'marginLeft': '10px' }}>
                <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                    <TextField fullWidth label={t('common.searchWithKeyword')} onChange={(event: React.ChangeEvent<HTMLInputElement>) => { setSearchKey(event.target.value); setPage(0); }} />
                </Grid>
                <Grid size={{ xs: 12, sm: 6, md: 2 }}>
                    <TextField select fullWidth label={t('workflow.catalog.status')} value={listStatus}
                        onChange={event => { setListStatus(event.target.value as 'all' | 'published' | 'draft'); setPage(0); }}>
                        <MenuItem value="all">{t('workflow.catalog.all')}</MenuItem>
                        <MenuItem value="published">{t('workflow.catalog.published')}</MenuItem>
                        <MenuItem value="draft">{t('workflow.catalog.draft')}</MenuItem>
                    </TextField>
                </Grid>
                <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                    <Link to="/workflow/00000000-0000-0000-0000-000000000000">
                        <Button variant="outlined" size={'large'} sx={{ width: '150px' }}>{t('common.new')}</Button>
                    </Link>
                </Grid>
            </Grid>

            <TableContainer component={Paper} sx={{ marginTop: '10px' }}>
                {workflowListLoading ? (<div><CircularProgress /></div>) : (
                    <Table>
                        <TableHead>
                            <TableRow>
                                <TableCell>{t('common.name')}</TableCell>
                                <TableCell>{t('workflow.catalog.status')}</TableCell>
                                <TableCell>{t('common.description')}</TableCell>
                                <TableCell>{t('workflow.activeVersion')}</TableCell>
                                <TableCell>{t('common.createdAt')}</TableCell>
                                <TableCell>{t('workflow.catalog.updatedAt')}</TableCell>
                                <TableCell>我的草稿</TableCell><TableCell>{t('common.actions')}</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {workflowDatas ? workflowDatas.map((workflowData) => (
                                <TableRow key={`${workflowData.status || 'published'}-${workflowData.id}`}>
                                    <TableCell>{workflowData.name || t('workflow.unnamed')}</TableCell>
                                    <TableCell><Chip size="small" variant={workflowData.status === 'draft' ? 'outlined' : 'filled'}
                                        color={workflowData.status === 'draft' ? 'warning' : workflowData.isActive === false ? 'default' : 'primary'}
                                        label={workflowData.status === 'draft' ? '未发布' : workflowData.isActive === false ? '已禁用' : '已启用'} /></TableCell>
                                    <TableCell>{workflowData.description}</TableCell>
                                    <TableCell>{workflowData.status === 'draft'
                                        ? (workflowData.version ? t('workflow.catalog.basedOn', { version: workflowData.version }) : t('workflow.catalog.unpublished'))
                                        : workflowData.version}</TableCell>
                                    <TableCell>{formatDate(workflowData.createdAt)}</TableCell>
                                    <TableCell>{formatDate(workflowData.updatedAt)}</TableCell>
                                    <TableCell>{workflowData.draftCount ? <Button variant="outlined" size="small" onClick={() => setDraftManager(workflowData)}>
                                        管理草稿（{workflowData.draftCount}）
                                    </Button> : <span style={{ color: '#757575' }}>暂无草稿</span>}</TableCell>
                                    <TableCell>
                                        {workflowData.status === 'draft' ? <Button component={Link}
                                            to={`/workflow/${workflowData.workflowId || '00000000-0000-0000-0000-000000000000'}?${new URLSearchParams({ draft_id: workflowData.id, ...(workflowData.version ? { version_name: workflowData.version } : {}) })}`}>
                                            {t('workflow.draft.continue')}</Button>
                                            : <><Button onClick={() => setOpenedWorkflowIdVersion(workflowData.workflowId)}>版本管理</Button><ExportWorkflow id={workflowData.workflowId}/><ImportWorkflow id={workflowData.workflowId} name={workflowData.name}/><Button disabled={busy} color={workflowData.isActive === false ? 'success' : 'warning'} onClick={() => setToggle(workflowData)}>{workflowData.isActive === false ? '启用' : '禁用'}</Button></>}
                                        {workflowData.status === 'draft' && <Button color="error" onClick={() => setDraftManager(workflowData)}>管理／删除草稿</Button>}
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
                page={total === 0 ? 0 : page}
                onPageChange={(_event: any, newPage) => setPage(newPage)}
                onRowsPerPageChange={(event: React.ChangeEvent<HTMLInputElement>) => {
                    setPerPage(parseInt(event.target.value, 10));
                    setPage(0);
                }}
            />
            <Dialog
                maxWidth="md"
                open={openedWorkflowIdVersion !== ''}
                keepMounted
                onClose={handleWorkflowVersionClose}
                aria-describedby="alert-dialog-slide-description"
                fullWidth
            >
                <DialogTitle>{t('workflow.versionList')}</DialogTitle>
                <DialogContent>
                    <WorkflowVersion workflowId={openedWorkflowIdVersion} />
                </DialogContent>
            </Dialog>
            {draftManager && <WorkflowDraftManager workflowId={draftManager.workflowId || '00000000-0000-0000-0000-000000000000'} draftId={!draftManager.workflowId || draftManager.workflowId === '00000000-0000-0000-0000-000000000000' ? draftManager.id : undefined}
                onClose={() => { setDraftManager(null); void fetchWorkflowList(); }} />}
            <Dialog open={!!toggle} onClose={busy ? undefined : () => setToggle(null)}><DialogTitle>确认{toggle?.isActive === false ? '启用' : '禁用'}工作流？</DialogTitle><DialogContent>{toggle?.name}：{toggle?.isActive === false ? '启用后恢复新工单申请。' : '禁用后不可新申请，已有工单仍可继续处理。'}</DialogContent><DialogActions><Button disabled={busy} onClick={() => setToggle(null)}>取消</Button><Button disabled={busy} onClick={toggleEnabled}>确认</Button></DialogActions></Dialog>
        </Card>

    );
}
