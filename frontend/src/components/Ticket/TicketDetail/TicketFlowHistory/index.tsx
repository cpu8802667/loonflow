import { Alert, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getTicketFlowHistory, saveForceEditHistory } from '../../../../services/ticket';
import RemoteUserPicker from '../../../commonComponents/RemoteUserPicker';
import { ITicketFlowHistoryItem } from '../../../../types/ticket';
import { formatDate, safeParseDate } from '../../../../utils/dateFormat';

interface Props { ticketId?: string; refreshToken?: number; canEdit?: boolean; }
const localTime = (value: string) => {
  const date = safeParseDate(value);
  return date && !Number.isNaN(date.getTime()) ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
};
export default function TicketFlowHistory({ ticketId, refreshToken, canEdit = false }: Props) {
  const [items, setItems] = useState<ITicketFlowHistoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [editing, setEditing] = useState<ITicketFlowHistoryItem | null>(null);
  const [comment, setComment] = useState(''), [actionName, setActionName] = useState(''), [operationTime, setOperationTime] = useState('');
  const [processorId, setProcessorId] = useState(''), [reason, setReason] = useState(''), [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false), [reload, setReload] = useState(0);
  const { t } = useTranslation();
  const displayAction = (item: ITicketFlowHistoryItem) => item.actionName || (item.actionType === 'suspend' ? '挂起' : item.actionType === 'resume' ? '恢复处理' : item.processorInfo?.processorType === 'system' && item.actionType === 'other'
    ? '系统处理' : t('ticket.actionName.' + item.actionType, { defaultValue: '其他操作' }));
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
  }, [ticketId, refreshToken, reload]);
  const openEdit = (item: ITicketFlowHistoryItem) => {
    setEditing(item); setComment(item.comment || ''); setActionName(displayAction(item));
    setOperationTime(localTime(item.createdAt)); setProcessorId(item.processorInfo?.processorType === 'user' ? item.processorInfo.processor : '');
    setReason(''); setSaveError('');
  };
  const save = async () => {
    if (!ticketId || !editing || saving) return;
    if (!reason.trim()) { setSaveError('请填写强制编辑原因'); return; }
    const changes: Record<string, any> = { comment };
    if (actionName !== displayAction(editing)) changes.actionName = actionName;
    if (processorId && processorId !== editing.processorInfo?.processor) changes.processorId = processorId;
    if (operationTime !== localTime(editing.createdAt)) {
      const date = new Date(operationTime);
      if (Number.isNaN(date.getTime())) { setSaveError('请输入有效的操作时间'); return; }
      changes.operationTime = date.toISOString();
    }
    setSaving(true); setSaveError('');
    try {
      const result = await saveForceEditHistory(ticketId, editing.id, { revision: editing.revision || '', reason: reason.trim(), changes });
      if (result.code !== 0) { setSaveError(result.msg); return; }
      setEditing(null); setReload(value => value + 1);
    } catch { setSaveError('保存失败，请重试'); }
    finally { setSaving(false); }
  };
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
          <TableCell>{t('common.action')}</TableCell><TableCell>{t('ticket.operationTime')}</TableCell><TableCell>处理意见</TableCell>{canEdit && <TableCell>超管操作</TableCell>}
        </TableRow></TableHead>
        <TableBody>{items.map(item => <TableRow key={item.id} hover>
          <TableCell>{item.nodeInfo?.name || '—'}</TableCell>
          <TableCell>{processorName(item.processorInfo)}</TableCell>
          <TableCell>{displayAction(item)}</TableCell>
          <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(item.createdAt)}</TableCell>
          <TableCell sx={{ maxWidth: 480, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{/^系统：进入子工单等待批次 [\da-f-]+$/i.test(item.comment || '')
            ? <><Typography variant="body2">已进入子工单实施节点，等待本批次子工单全部终结。</Typography><Typography variant="caption" color="text.secondary">{item.comment?.replace('系统：进入子工单等待批次 ', '批次：')}</Typography></>
            : item.comment || '—'}</TableCell>
          {canEdit && <TableCell><Button size="small" onClick={() => openEdit(item)}>强制编辑</Button></TableCell>}
        </TableRow>)}
          {!items.length && <TableRow><TableCell colSpan={canEdit ? 6 : 5} align="center" sx={{ color: 'text.secondary' }}>
            {loading ? <CircularProgress size={20} aria-label="加载流转日志" /> : ticketId ? t('common.noRecord') : '工单提交后显示流转记录'}
          </TableCell></TableRow>}
        </TableBody>
      </Table>
    </TableContainer>
    <Dialog open={!!editing} onClose={() => { if (!saving) setEditing(null); }} fullWidth maxWidth="sm">
      <DialogTitle>强制编辑流转记录</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Alert severity="warning">修改展示内容并记录后台审计，不新增流转记录，不改变原始节点、路由和审批结果。</Alert>
        {saveError && <Alert severity="error">{saveError}</Alert>}
        <TextField label="流程节点（原始记录）" value={editing?.nodeInfo?.name || ''} disabled fullWidth size="small" />
        <RemoteUserPicker label="显示的操作人" multiple={false} ids={processorId ? [processorId] : []} onChange={ids => setProcessorId(ids[0] || '')} disabled={saving} />
        <TextField label="显示的动作名称" value={actionName} onChange={event => setActionName(event.target.value)} disabled={saving} inputProps={{ maxLength: 100 }} size="small" />
        <TextField label="显示的操作时间" type="datetime-local" value={operationTime} onChange={event => setOperationTime(event.target.value)} disabled={saving} InputLabelProps={{ shrink: true }} size="small" />
        <TextField label="处理意见" value={comment} onChange={event => setComment(event.target.value)} disabled={saving} multiline rows={3} inputProps={{ maxLength: 10000 }} />
        <TextField label="强制编辑原因" required value={reason} onChange={event => setReason(event.target.value)} disabled={saving} multiline rows={2} inputProps={{ maxLength: 1000 }} />
      </DialogContent>
      <DialogActions><Button disabled={saving} onClick={() => setEditing(null)}>取消</Button><Button disabled={saving} onClick={save}>保存修改</Button></DialogActions>
    </Dialog>
  </Paper>;
}
