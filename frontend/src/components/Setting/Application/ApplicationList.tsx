import { IApplicationResEntity } from '@/types/application';
import { Delete as DeleteIcon, Edit as EditIcon } from '@mui/icons-material';
import { Button, Card, CardHeader, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField } from '@mui/material';
import Grid from '@mui/material/Grid2';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useSnackbar from '../../../hooks/useSnackbar';
import { delApplicationDetail, getApplicationList } from '../../../services/application';
import ApplicationDialog from './ApplicationDialog';
import ApplicationIntegrationGuide from './ApplicationIntegrationGuide';
import ApplicationWorkflowPermissionDialog from './ApplicationWorkflowPermissionDialog';



export function ApplicationList() {
  const { t } = useTranslation();
  const [applicationDatas, setApplicationDatas] = useState<IApplicationResEntity[]>([]);
  const [applicationListLoading, setApplicationListLoading] = useState<boolean>(false);
  const [searchKey, setSearchKey] = useState('');
  const [page, setPage] = useState(0);
  const [perPage, setPerPage] = useState(10);
  const [total, setTotal] = useState(0);
  const [openApp, setOpenApp] = useState(false);
  const [openDeleteConfirm, setOpenDeleteConfirm] = useState(false);
  const [openedAppId, setOpenedAppId] = useState('');
  const [delAppId, setDelAppId] = useState('');
  const [openWorkflowPermission, setOpenWorkflowPermission] = useState(false);
  const [workflowPermissionAppId, setWorkflowPermissionAppId] = useState('');
  const [workflowPermissionAppName, setWorkflowPermissionAppName] = useState('');
  const { showMessage } = useSnackbar();
  const sequence = useRef(0);
  const deleteGuard = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const [revision, setRevision] = useState(0);

  const fetchApplicationList = useCallback(async () => {
    const request = ++sequence.current;
    try {
      setApplicationListLoading(true);
      const res = await getApplicationList(searchKey, page, perPage, 'all');
      if (request !== sequence.current) return;
      if (res.code === 0) {
        setApplicationDatas(res.data.applicationList);
        setTotal(res.data.total);
        const lastPage = Math.max(0, Math.ceil(res.data.total / perPage) - 1);
        if (page > lastPage) setPage(lastPage);
      } else {
        showMessage(res.msg, 'error');
      }
    } catch (error: any) {
      if (request === sequence.current) showMessage(error.message || '加载应用列表失败', 'error');
      console.log(error);
    } finally {
      if (request === sequence.current) setApplicationListLoading(false);
    }
  }, [searchKey, page, perPage, showMessage]);

  useEffect(() => {
    const requests = sequence;
    void fetchApplicationList();
    return () => { requests.current++; };
  }, [fetchApplicationList, revision]);

  const handleConfirmDelete = async (applicationId: string) => {
    if (deleteGuard.current) return;
    deleteGuard.current = true; setDeleting(true);
    try {
      const result = await delApplicationDetail(applicationId);
      if (result.code !== 0) throw Error(result.msg);
      setRevision(value => value + 1); showMessage('应用删除成功', 'success'); setOpenDeleteConfirm(false);
    } catch (error: any) { showMessage(error.response?.data?.msg || error.message || '删除失败，请重试', 'error'); }
    finally { deleteGuard.current = false; setDeleting(false); }
  };

  const handleConfirmClose = () => {
    setOpenDeleteConfirm(false);
  }
  const handleDeleteClick = (applicationId: string) => {
    setOpenDeleteConfirm(true);
    setDelAppId(applicationId);
  }

  const handleChangePage = (_event: any, newPage: number) => {
    setPage(newPage);
  }
  const handleChangeKeyword = (event: React.ChangeEvent<HTMLInputElement>) => {
    setSearchKey(event.target.value);
    setPage(0);
  }
  const handleChangeRowsPerPage = (event: React.ChangeEvent<HTMLInputElement>) => {
    setPerPage(parseInt(event.target.value, 10));
    setPage(0);
  };

  const handleOpenNewApp = () => {
    setOpenedAppId('');
    setOpenApp(true);
  }
  const handleOpenApp = (applicationId: string) => {
    setOpenedAppId(applicationId)
    setOpenApp(true);
  }

  const closeDialog = () => {
    setOpenApp(false);
    setOpenedAppId('');
  }

  const closeWorkflowPermissionDialog = () => {
    setOpenWorkflowPermission(false);
    setWorkflowPermissionAppId('');
    setWorkflowPermissionAppName('');
  }

  return (
    <Card>
      <CardHeader title={t('setting.application.applicationList')} />
      <ApplicationIntegrationGuide />
      <Grid container spacing={4} justifyContent="left" alignItems="center" sx={{ 'marginLeft': '10px' }}>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <TextField fullWidth value={searchKey} label={t('common.searchWithKeyword')} onChange={handleChangeKeyword} />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <Button variant="outlined" size={'large'} sx={{ width: '150px' }} onClick={handleOpenNewApp}>{t('common.new')}</Button>
        </Grid>
      </Grid>

      <TableContainer component={Paper} sx={{ marginTop: '10px' }}>
        {applicationListLoading ? (<div><CircularProgress /></div>) : (
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>{t('common.name')}</TableCell>
                <TableCell>{t('common.description')}</TableCell>
                <TableCell>{t('common.type')}</TableCell>
                <TableCell>{t('common.actions')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {applicationDatas ? applicationDatas.map((application) => (
                <TableRow key={application.id}>
                  <TableCell>{application.name}</TableCell>
                  <TableCell>{application.description}</TableCell>
                  <TableCell>{t(`common.${application.type}`)}</TableCell>
                  <TableCell>
                    <div>
                      <Button size="small" startIcon={<EditIcon />} onClick={() => handleOpenApp(application.id)}>{t('common.edit')}</Button>
                      <Button size="small" startIcon={<DeleteIcon />} color="error" onClick={() => handleDeleteClick(application.id)}>{t('common.delete')}</Button>
                    </div>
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
        onPageChange={handleChangePage}
        onRowsPerPageChange={handleChangeRowsPerPage}
      />
      <ApplicationDialog onSaved={() => { if (!openedAppId) { setPage(0); setSearchKey(''); } setRevision(value => value + 1); }} open={openApp} applicationId={openedAppId} onClose={() => closeDialog()} />
      <ApplicationWorkflowPermissionDialog
        open={openWorkflowPermission}
        applicationId={workflowPermissionAppId}
        applicationName={workflowPermissionAppName}
        onClose={() => closeWorkflowPermissionDialog()}
      />
      <Dialog open={openDeleteConfirm} onClose={deleting ? undefined : handleConfirmClose}>
        <DialogTitle>{t('common.confirm')}</DialogTitle>
        <DialogContent>
          <p>{t('common.wantDeleteRecord')}</p>
        </DialogContent>
        <DialogActions>
          <Button disabled={deleting} onClick={handleConfirmClose} color="primary">
            {t('common.cancel')}
          </Button>
          <Button disabled={deleting} onClick={() => handleConfirmDelete(delAppId)} color="error">
            {t('common.confirm')}
          </Button>
        </DialogActions>

      </Dialog>
    </Card>
  )

}
