import { Button, Chip, MenuItem, Card, CardHeader, CircularProgress, Dialog, DialogContent, DialogTitle, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField } from '@mui/material';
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

    const handleWorkflowVersionClose = () => {
        setOpenedWorkflowIdVersion('');
        void fetchWorkflowList();
    }

    return (
        <Card>
            <CardHeader title={t('workflow.workflowList')} />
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
                                <TableCell>{t('common.actions')}</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {workflowDatas ? workflowDatas.map((workflowData) => (
                                <TableRow key={`${workflowData.status || 'published'}-${workflowData.id}`}>
                                    <TableCell>{workflowData.name || t('workflow.unnamed')}</TableCell>
                                    <TableCell><Chip size="small" variant={workflowData.status === 'draft' ? 'outlined' : 'filled'}
                                        color={workflowData.status === 'draft' ? 'warning' : 'primary'}
                                        label={t(workflowData.status === 'draft' ? 'workflow.catalog.draft' : 'workflow.catalog.published')} /></TableCell>
                                    <TableCell>{workflowData.description}</TableCell>
                                    <TableCell>{workflowData.status === 'draft'
                                        ? (workflowData.version ? t('workflow.catalog.basedOn', { version: workflowData.version }) : t('workflow.catalog.unpublished'))
                                        : workflowData.version}</TableCell>
                                    <TableCell>{formatDate(workflowData.createdAt)}</TableCell>
                                    <TableCell>{formatDate(workflowData.updatedAt)}</TableCell>
                                    <TableCell>
                                        {workflowData.status === 'draft' ? <Button component={Link}
                                            to={`/workflow/${workflowData.workflowId || '00000000-0000-0000-0000-000000000000'}?${new URLSearchParams({ draft_id: workflowData.id, ...(workflowData.version ? { version_name: workflowData.version } : {}) })}`}>
                                            {t('workflow.draft.continue')}</Button>
                                            : <Button onClick={() => setOpenedWorkflowIdVersion(workflowData.workflowId)}>{t('common.edit')}</Button>}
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
        </Card>

    );
}
