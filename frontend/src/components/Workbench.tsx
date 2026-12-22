import { Box, Button, Card, CardContent, Typography, Autocomplete, TextField, Link } from '@mui/material';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ISimpleWorkflowEntity } from '../types/workflow';
import useSnackbar from '../hooks/useSnackbar';
import { getSimpleWorkflowList } from '../services/workflow';
import TicketDetail from './Ticket/TicketDetail';
import SLADashboard from './SLADashboard';

export default function Workbench() {
  const [workflows, setWorkflows] = useState<ISimpleWorkflowEntity[]>([]);
  const [selected, setSelected] = useState<ISimpleWorkflowEntity | null>(null);
  const [activeWorkflow, setActiveWorkflow] = useState<string>('');
  const [ticketId, setTicketId] = useState<string>('');
  const [refreshToken, setRefreshToken] = useState(0);
  const { showMessage } = useSnackbar();
  const { t } = useTranslation();
  const navigate = useNavigate();
  useEffect(() => {
    let cancelled = false;
    getSimpleWorkflowList('', 1, 10000).then(res => {
      if (cancelled) return;
      if (res.code === 0) setWorkflows(res.data.workflowInfoList);
      else showMessage(res.msg, 'error');
    }).catch(error => { if (!cancelled) showMessage(error.message, 'error'); });
    return () => { cancelled = true; };
  }, [showMessage]);
  return <Box sx={{ width: '100%', minWidth: 0 }}>
    {!activeWorkflow && !ticketId && <SLADashboard />}
    <Card variant="outlined" sx={{ mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, md: 3 } }}>
        <Typography variant="h5" fontWeight={600} sx={{ mb: 1 }}>工作台</Typography>
        <Typography color="text.secondary" variant="body2" sx={{ mb: 3 }}>选择工作流后新建工单，在下方完成填写与提交。</Typography>
        <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
          <Autocomplete value={selected} options={workflows} getOptionLabel={option => option.name}
            isOptionEqualToValue={(a, b) => a.workflowId === b.workflowId}
            onChange={(_, value) => setSelected(value)} noOptionsText={t('ticket.noWorkflowOption')}
            sx={{ flex: '1 1 320px', maxWidth: 640 }}
            renderInput={params => <TextField {...params} label={t('ticket.selectWorkflowForNewTicket')} size="small" />} />
          <Button variant="contained" disabled={!selected || (!!activeWorkflow && !ticketId)} onClick={() => {
            if (!selected) return;
            setTicketId(''); setActiveWorkflow(selected.workflowId);
          }}>{t('ticket.newTicket')}</Button>
          <Button variant="outlined" onClick={() => navigate('/ticket/duty')}>查看待办</Button>
        </Box>
        {!workflows.length && <Typography variant="body2" sx={{ mt: 2 }}>{t('ticket.noWorkflowGuidePrefix')}
          <Link component="button" onClick={() => navigate('/workflow')}>{t('ticket.goCreateWorkflow')}</Link>
        </Typography>}
      </CardContent>
    </Card>
    {activeWorkflow || ticketId ? <TicketDetail key={ticketId || activeWorkflow}
      workflowId={ticketId ? undefined : activeWorkflow} ticketId={ticketId || undefined} refreshToken={refreshToken}
      onTicketHandledChange={(id, actionType) => { if (!['add_comment', 'save_draft'].includes(actionType || '')) { navigate('/ticket/duty'); return; } if (actionType !== 'save_draft') showMessage(ticketId ? t('ticket.ticketHandled') : t('ticket.ticketCreated'), 'success'); setTicketId(id); setRefreshToken(value => value + 1); }} />
      : <Box sx={{ textAlign: 'center', py: 8, border: '1px dashed', borderColor: 'divider', borderRadius: 2, bgcolor: 'background.paper' }}>
        <Typography variant="h6" sx={{ mb: 1 }}>开始填写新工单</Typography>
        <Typography color="text.secondary">选择上方工作流并点击“新建工单”，表单将在这里展开。</Typography>
      </Box>}
  </Box>;
}
