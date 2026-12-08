import { Alert, CircularProgress, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getTicketFlowHistory } from '../../../../services/ticket';
import { ITicketFlowHistoryItem } from '../../../../types/ticket';
import { formatDate } from '../../../../utils/dateFormat';

interface Props { ticketId?: string; refreshToken?: number; }
export default function TicketFlowHistory({ ticketId, refreshToken }: Props) {
  const [items, setItems] = useState<ITicketFlowHistoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const { t } = useTranslation();
  useEffect(() => {
    let cancelled = false;
    setItems([]); setError(false); setLoading(!!ticketId);
    if (ticketId) getTicketFlowHistory(ticketId).then(res => {
      if (cancelled) return;
      if (res.code === 0) setItems((res.data as any)?.ticketFlowHistoryList || []);
      else setError(true);
    }).catch(() => { if (!cancelled) setError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [ticketId, refreshToken]);
  const processorName = (person: ITicketFlowHistoryItem['processorInfo']) => {
    const name = person?.processorName || person?.processor_name || person?.processor || '—';
    const alias = person?.processorAlias || person?.processor_alias;
    return alias ? `${name} (${alias})` : name;
  };
  return <Paper variant="outlined" sx={{ mt: 2, p: { xs: 2, md: 3 }, borderRadius: 1 }}>
    <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 2 }}>流转日志</Typography>
    {error && <Alert severity="warning" sx={{ mb: 2 }}>流转日志加载失败，请刷新页面重试。</Alert>}
    <TableContainer>
      <Table size="small" aria-label="流转日志" sx={{ minWidth: 640, '& th': { bgcolor: '#f7f8fa', fontWeight: 600 }, '& td, & th': { py: 1.5, borderColor: '#edf0f2' } }}>
        <TableHead><TableRow>
          <TableCell>流程节点</TableCell><TableCell>{t('ticket.processor')}</TableCell>
          <TableCell>{t('common.action')}</TableCell><TableCell>{t('ticket.operationTime')}</TableCell><TableCell>处理意见</TableCell>
        </TableRow></TableHead>
        <TableBody>{items.map(item => <TableRow key={item.id} hover>
          <TableCell>{item.nodeInfo?.name || '—'}</TableCell>
          <TableCell>{processorName(item.processorInfo)}</TableCell>
          <TableCell>{item.actionName || t('ticket.actionName.' + item.actionType)}</TableCell>
          <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(item.createdAt)}</TableCell>
          <TableCell sx={{ maxWidth: 480, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.comment || '—'}</TableCell>
        </TableRow>)}
          {!items.length && <TableRow><TableCell colSpan={5} align="center" sx={{ color: 'text.secondary' }}>
            {loading ? <CircularProgress size={20} aria-label="加载流转日志" /> : ticketId ? t('common.noRecord') : '工单提交后显示流转记录'}
          </TableCell></TableRow>}
        </TableBody>
      </Table>
    </TableContainer>
  </Paper>;
}
