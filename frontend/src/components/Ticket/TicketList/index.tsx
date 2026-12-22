import RemoteUserPicker from '../../commonComponents/RemoteUserPicker';
import FlowOverview from './FlowOverview';
import FieldSearch from './FieldSearch';
import { ISimpleWorkflowEntity } from '@/types/workflow';
import { Alert, Button, CardContent, CardHeader, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField } from '@mui/material';
import Autocomplete from '@mui/material/Autocomplete';
import Card from '@mui/material/Card';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import i18n from '../../../i18n';
import { batchCloseTickets, getTicketList } from '../../../services/ticket';
import { getSimpleWorkflowList } from '../../../services/workflow';

import useSnackbar from '../../../hooks/useSnackbar';
import { formatDate } from '../../../utils/dateFormat';



import { ITicketListResEntity, TicketFieldFilter } from '@/types/ticket';
import Grid from '@mui/material/Grid2';
import MuiLink from '@mui/material/Link';

interface IOption {
  label: string;
  value: string;
}

function TicketList({ category, refreshToken }: { category: string; refreshToken?: number | string | boolean }) {
  const { t } = useTranslation();
  const [flowTicketId, setFlowTicketId] = useState('');
  const [selectedTickets, setSelectedTickets] = useState<string[]>([]);
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchReason, setBatchReason] = useState('');
  const [batchConfirmed, setBatchConfirmed] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchResult, setBatchResult] = useState<{ ticketId: string; success: boolean; message?: string }[]>([]);
  const eligible = ticketListEligible;
  const oversight = category === 'view' || category === 'intervene';
  const [actState, setActState] = useState(category === 'intervene' ? 'on_going' : '');
  const stateLabels: Record<string, string> = { 'on-going': '处理中', on_going: '处理中', in_draft: '草稿中', rejected: '已驳回', withdrawn: '已撤回', finished: '已完成', closed: '已关闭', force_closed: '强制关闭' };
  useEffect(() => { setActState(category === 'intervene' ? 'on_going' : ''); setPage(0); }, [category]);
  const [workflowList, setWorkflowList] = useState<ISimpleWorkflowEntity[]>([]);
  const [workflowCounts, setWorkflowCounts] = useState<{ workflowId: string; pendingCount: number; name: string }[]>([]);
  const listRequest = useRef(0);
  const [workflowValue, setWorkflowValue] = useState<ISimpleWorkflowEntity | null>(null);
  const [ticketList, setTicketList] = useState<ITicketListResEntity[]>([]);
  const selectableIds = ticketList.filter(eligible).map(ticket => String(ticket.id));

  const [page, setPage] = useState(0)
  const [perPage, setPerPage] = useState(10)
  const [total, setTotal] = useState(0)
  const [searchValue, setSearchValue] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [fieldFilters, setFieldFilters] = useState<TicketFieldFilter[]>([]);
  const [appliedFieldFilters, setAppliedFieldFilters] = useState<TicketFieldFilter[]>([]);
  const fieldFiltersKey = JSON.stringify(appliedFieldFilters);
  const [createDateStart, setCreateDateStart] = useState<string>('');
  const [createDateEnd, setCreateDateEnd] = useState<string>('');
  const [showDateStart, setShowDateStart] = useState<boolean>(false);
  const [showDateEnd, setShowDateEnd] = useState<boolean>(false);

  const [selectedUser, setSelectedUser] = useState<IOption | null>(null);
  useEffect(() => setSelectedTickets([]), [category, page, perPage, actState, selectedUser?.value, workflowValue?.id, appliedSearch, createDateStart, createDateEnd, fieldFiltersKey]);
  useEffect(() => { setFieldFilters([]); setAppliedFieldFilters([]); }, [category]);



  const { showMessage } = useSnackbar();
  let listTitle = t('ticket.allTickets');
  if (category === 'owner') {
    listTitle = t('ticket.owerTickets');
  } else if (category === 'view') {
    listTitle = t('ticket.viewTickets');
  } else if (category === 'duty') {
    listTitle = t('ticket.dutyTickets');
  } else if (category === 'relation') {
    listTitle = t('ticket.relationTickets');
  } else if (category === 'intervene') {
    listTitle = t('ticket.interveneTickets')

  }

  useEffect(() => {
    const fetchSimpleWorkflow = async () => {
      try {
        const res = await getSimpleWorkflowList('', 1, 10000);
        if (res.code === 0) {
          console.log('res.data.wokflow_info_listres.data.wokflow_info_list:', res)
          // Simple workflow rows use BasicInfo IDs; ticket APIs require workflow IDs.
          setWorkflowList(res.data.workflowInfoList.map(workflow => ({ ...workflow, id: workflow.workflowId })));
        } else {
          showMessage(res.msg, 'error');
        }
      } catch (error: any) {
        showMessage(error.message, 'error');
        console.log(error);
      }
    };
    fetchSimpleWorkflow();
  }, [showMessage]);

  const fetchTicketList = useCallback(async (searchValue: string = appliedSearch) => {
    const request = ++listRequest.current;
    try {
      const res = await getTicketList({ category, page, perPage, searchValue, actState, creatorId: selectedUser?.value, createDateStart, createDateEnd, workflowId: workflowValue?.id, customFilters: JSON.parse(fieldFiltersKey) });
      if (request !== listRequest.current) return;
      if (res.code === 0) {
        setTicketList(res.data.ticketList);
        setTotal(res.data.total);
        setWorkflowCounts(category === 'duty' ? res.data.workflowCounts || [] : []);
      } else {
        setTicketList([]); setTotal(0);
        showMessage(res.msg, 'error');
      }
    } catch (error: any) {
      if (request !== listRequest.current) return;
      showMessage(error.message, 'error');
      console.log(error);
    }
  }, [category, page, perPage, actState, appliedSearch, selectedUser?.value, createDateStart, createDateEnd, workflowValue?.id, showMessage, fieldFiltersKey]);
  const workflowOptions = category === 'duty' ? [...workflowList,
    ...workflowCounts.filter(item => !workflowList.some(workflow => workflow.id === item.workflowId)).map(item => ({
      id: item.workflowId, workflowId: item.workflowId, name: item.name, description: ''
    }))] : workflowList;

  useEffect(() => {
    const requests = listRequest;
    fetchTicketList();
    return () => { requests.current++; };
  }, [fetchTicketList, refreshToken])

  const handleChangePage = (_event: any, newPage: number) => {
    setPage(newPage);
  }

  const handleChangeRowsPerPage = (event: React.ChangeEvent<HTMLInputElement>) => {
    setPerPage(parseInt(event.target.value, 10));
    setPage(0);
  };

  const handleTicketSearch = async () => {
    if (page === 0 && appliedSearch === searchValue && fieldFiltersKey === JSON.stringify(fieldFilters)) await fetchTicketList(searchValue);
    else { setPage(0); setAppliedSearch(searchValue); setAppliedFieldFilters(fieldFilters); }
  }

  const closeSelected = async () => {
    if (batchRunning || !batchConfirmed || !batchReason.trim() || !selectedTickets.length) return;
    setBatchRunning(true);
    try {
      const response = await batchCloseTickets(selectedTickets, batchReason.trim());
      if (response.code !== 0) { showMessage(response.msg || '批量关闭失败', 'error'); return; }
      setBatchResult(response.data.results);
      setBatchOpen(false);
      setSelectedTickets([]);
      await fetchTicketList();
    } catch { showMessage('请求失败，结果可能未知，请刷新列表核对后再操作', 'error'); }
    finally { setBatchRunning(false); }
  };

  return (
    <React.Fragment>
      <Card>
        <CardHeader title={listTitle} />
        <CardContent>
          {batchResult.length > 0 && <Alert severity={batchResult.some(item => !item.success) ? 'warning' : 'success'} sx={{ mb: 2 }} onClose={() => setBatchResult([])}>
            已关闭 {batchResult.filter(item => item.success).length} 张，失败 {batchResult.filter(item => !item.success).length} 张。
            {batchResult.filter(item => !item.success).map(item => <div key={item.ticketId}>{item.ticketId}：{item.message}</div>)}
          </Alert>}
          {oversight && <Alert severity="info" sx={{ mb: 2 }}>{category === 'view'
            ? '显示已授权查看的流程工单。可通过人员、角色或部门获得授权。'
            : '显示已授权干预的流程工单。默认查看处理中工单；已结束工单仅可查询记录。'}</Alert>}
          <Grid container spacing={1} justifyContent="left" alignItems="center">
            <Grid size={{ xs: 12, sm: 6, md: 2 }}>
              <TextField fullWidth label={t('ticket.keyword')} placeholder="标题 / SN，支持任意片段" size="small" value={searchValue} onChange={(e) => setSearchValue(e.target.value)} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 2 }}>
              <RemoteUserPicker label={t('ticket.creator')} multiple={false}
                ids={selectedUser ? [selectedUser.value] : []}
                onChange={ids => setSelectedUser(ids[0] ? { value: ids[0], label: '' } : null)} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 2 }}>
              <TextField
                fullWidth
                label={t('ticket.createDateStart')}
                type="date"
                slotProps={{
                  inputLabel: { shrink: true },
                  input: {
                    lang: i18n.language,
                    style: { colorScheme: 'light' }
                  }
                }}
                size="small"
                value={createDateStart || (showDateStart ? new Date().toISOString().split('T')[0] : '')}
                onChange={(e) => {
                  setCreateDateStart(e.target.value);
                  setShowDateStart(true);
                }}
                onFocus={() => setShowDateStart(true)}
                onBlur={() => {
                  if (!createDateStart) {
                    setShowDateStart(false);
                  }
                }}
                InputLabelProps={{ shrink: true }}
                sx={{
                  '& input[type="date"]::-webkit-calendar-picker-indicator': {
                    opacity: 1
                  },
                  '& input[type="date"]': {
                    colorScheme: 'light',
                    color: createDateStart ? 'inherit' : (showDateStart ? 'inherit' : 'transparent')
                  }
                }}
                inputProps={{
                  'data-placeholder': '',
                  'data-empty': 'true'
                }}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 2 }}>
              <TextField
                fullWidth
                label={t('ticket.createDateEnd')}
                type="date"
                slotProps={{
                  inputLabel: { shrink: true },
                  input: {
                    lang: i18n.language,
                    style: { colorScheme: 'light' }
                  }
                }}
                size="small"
                value={createDateEnd || (showDateEnd ? new Date().toISOString().split('T')[0] : '')}
                onChange={(e) => {
                  setCreateDateEnd(e.target.value);
                  setShowDateEnd(true);
                }}
                onFocus={() => setShowDateEnd(true)}
                onBlur={() => {
                  if (!createDateEnd) {
                    setShowDateEnd(false);
                  }
                }}
                InputLabelProps={{ shrink: true }}
                sx={{
                  '& input[type="date"]::-webkit-calendar-picker-indicator': {
                    opacity: 1
                  },
                  '& input[type="date"]': {
                    colorScheme: 'light',
                    color: createDateEnd ? 'inherit' : (showDateEnd ? 'inherit' : 'transparent')
                  }
                }}
                inputProps={{
                  'data-placeholder': '',
                  'data-empty': 'true'
                }}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 2 }}>
              <Autocomplete
                value={workflowValue}
                onChange={(event, newValue) => { setWorkflowValue(newValue); setPage(0); setFieldFilters([]); setAppliedFieldFilters([]); }}
                getOptionLabel={(option) => category === 'duty' ? `${option.name}（${workflowCounts.find(item => item.workflowId === option.id)?.pendingCount || 0}）` : option.name}
                isOptionEqualToValue={(option, selected) => option.id === selected.id}
                disablePortal
                options={workflowOptions}
                sx={{ marginLeft: 0, marginRight: 0 }}
                renderInput={(params) => <TextField {...params} label="工作流" size="small" />}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 2 }}>
              <Button variant="outlined" sx={{ height: '40px', width: '100px' }} size="small" onClick={handleTicketSearch}>{t('common.search')}</Button>
            </Grid>

          </Grid>
          <FieldSearch key={`${category}:${workflowValue?.id || ''}`} workflowId={workflowValue?.id} category={category} value={fieldFilters} onChange={setFieldFilters} onApply={handleTicketSearch}
            onClear={() => { setFieldFilters([]); setAppliedFieldFilters([]); setPage(0); }} />
          {oversight && <TextField select size="small" label="工单状态" value={actState}
            onChange={event => { setActState(event.target.value); setPage(0); }} sx={{ minWidth: 150, mt: 2 }}>
            <MenuItem value="">全部状态</MenuItem>
            {Object.entries(stateLabels).filter(([value]) => value !== 'on-going' && value !== 'in_draft').map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
          </TextField>}
          {category === 'intervene' && <Button color="error" variant="outlined" sx={{ mt: 2, ml: 2 }} disabled={!selectedTickets.length || batchRunning}
            onClick={() => { setBatchReason(''); setBatchConfirmed(false); setBatchOpen(true); }}>批量关闭（已选 {selectedTickets.length}）</Button>}

          <TableContainer sx={{ marginTop: '10px', boxShadow: 'none' }}>
            <Table>
              <TableHead>
                <TableRow>
                  {category === 'intervene' && <TableCell padding="checkbox"><Checkbox inputProps={{ 'aria-label': '选择当前页可关闭工单' }}
                    disabled={!selectableIds.length || batchRunning} checked={selectableIds.length > 0 && selectableIds.every(id => selectedTickets.includes(id))}
                    indeterminate={selectedTickets.length > 0 && !selectableIds.every(id => selectedTickets.includes(id))}
                    onChange={(_, checked) => setSelectedTickets(checked ? selectableIds : [])} /></TableCell>}
                  {/* <TableCell>Id</TableCell> */}
                  <TableCell>{t('ticket.ticketTitle')}</TableCell>
                  <TableCell>工单编号 SN</TableCell>
                  <TableCell>{t('ticket.ticketType')}</TableCell>
                  <TableCell>{t('ticket.approveState')}</TableCell>
                  <TableCell>{t('ticket.ticketCreator')}</TableCell>
                  <TableCell>{t('ticket.ticketCreateTime')}</TableCell>
                  {oversight && <><TableCell>当前节点</TableCell><TableCell>当前处理人</TableCell><TableCell>总耗时</TableCell></>}
                  <TableCell>{t('common.actions')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {ticketList ? ticketList.map((ticket) => (
                  <TableRow key={ticket.id}>
                    {category === 'intervene' && <TableCell padding="checkbox"><Checkbox inputProps={{ 'aria-label': `选择工单 ${ticket.title}` }}
                      disabled={!eligible(ticket) || batchRunning} checked={selectedTickets.includes(String(ticket.id))}
                      onChange={(_, checked) => setSelectedTickets(ids => checked ? [...ids, String(ticket.id)] : ids.filter(id => id !== String(ticket.id)))} /></TableCell>}
                    {/* <TableCell>{ticket.id}</TableCell> */}
                    <TableCell>{ticket.title}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap', fontFamily: 'monospace' }}>{ticket.sn || '—'}</TableCell>
                    <TableCell>{ticket.workflowInfo.name}</TableCell>
                    <TableCell><Chip size="small" label={stateLabels[ticket.actState] || ticket.actState}
                      color={ticket.actState === 'finished' ? 'success' : ['on-going', 'on_going'].includes(ticket.actState) ? 'primary' : 'default'} /></TableCell>
                    <TableCell>
                      {ticket.creatorInfo.alias ? `${ticket.creatorInfo.name}(${ticket.creatorInfo.alias})` : ticket.creatorInfo.name}
                    </TableCell>
                    <TableCell>{formatDate(ticket.createdAt)}</TableCell>
                    {oversight && <><TableCell>{ticket.currentNodeNames?.join('、') || '—'}</TableCell>
                      <TableCell>{ticket.currentAssigneeNames?.join('、') || '—'}</TableCell>
                      <TableCell>{Math.floor((ticket.elapsedMinutes || 0) / 60)}小时{(ticket.elapsedMinutes || 0) % 60}分</TableCell></>}
                    <TableCell align="left">
                      <MuiLink component={Link} to={`/ticket/${ticket.id}`} underline="none" color="primary">
                        {category === 'intervene' ? '工单干预' : t('common.detail')}
                      </MuiLink>
                      <Button size="small" sx={{ ml: 1 }} onClick={() => setFlowTicketId(String(ticket.id))}>查看流程</Button>
                    </TableCell>
                  </TableRow>
                )) : null}
                {!ticketList.length && <TableRow><TableCell colSpan={category === 'intervene' ? 11 : oversight ? 10 : 7} align="center" sx={{ py: 5 }}>
                  {oversight ? '暂无符合条件的工单，请检查筛选条件或流程权限配置' : '暂无工单'}
                </TableCell></TableRow>}
              </TableBody>
            </Table>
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
        </CardContent>

      </Card>
      {flowTicketId && <FlowOverview ticketId={flowTicketId} onClose={() => setFlowTicketId('')} />}
      <Dialog open={batchOpen} onClose={() => { if (!batchRunning) setBatchOpen(false); }} maxWidth="sm" fullWidth>
        <DialogTitle>批量关闭工单</DialogTitle><DialogContent>
          <Alert severity="warning" sx={{ mb: 2 }}>将关闭勾选的 {selectedTickets.length} 张工单并清理待办。每张工单都会重新校验干预权限与状态。</Alert>
          <TextField fullWidth required multiline minRows={3} label="关闭原因" value={batchReason}
            onChange={event => setBatchReason(event.target.value)} disabled={batchRunning} inputProps={{ maxLength: 1000 }} />
          <FormControlLabel control={<Checkbox checked={batchConfirmed} disabled={batchRunning} onChange={(_, checked) => setBatchConfirmed(checked)} />}
            label="确认关闭以上勾选工单" />
        </DialogContent><DialogActions><Button disabled={batchRunning} onClick={() => setBatchOpen(false)}>取消</Button>
          <Button color="error" disabled={batchRunning || !batchConfirmed || !batchReason.trim()} onClick={() => void closeSelected()}>{batchRunning ? '正在关闭…' : '确认关闭'}</Button>
        </DialogActions>
      </Dialog>
    </React.Fragment >
  );
}

export default TicketList;

function ticketListEligible(ticket: ITicketListResEntity) {
  return !['in_draft', 'finished', 'closed', 'force_closed'].includes(ticket.actState);
}
