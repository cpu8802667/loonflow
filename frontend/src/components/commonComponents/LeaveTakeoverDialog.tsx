import { useEffect, useRef, useState } from 'react';
import { Alert, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Button, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import RemoteUserPicker from './RemoteUserPicker';
import apiClient from '../../services/api';

const local = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const states: Record<string, string> = { active: '生效中', scheduled: '待生效', expired: '已到期', cancelled: '已取消' };
export default function LeaveTakeoverDialog({ open, onClose, userId, userName }: { open: boolean; onClose: () => void; userId?: string; userName?: string }) {
  const [delegate, setDelegate] = useState<string[]>([]), [start, setStart] = useState(''), [end, setEnd] = useState('');
  const [note, setNote] = useState(''), [transfer, setTransfer] = useState(false), [count, setCount] = useState(0), [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [success, setSuccess] = useState('');
  const guard = useRef(false);
  const path = userId ? `/api/v1.0/accounts/users/${userId}/leave_takeover` : '/api/v1.0/accounts/leave_takeover';
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true); setError(''); setSuccess(''); setTransfer(false); setDelegate([]);
    const now = new Date(); setStart(local(now)); setEnd(local(new Date(now.getTime() + 8 * 3600000))); setNote(''); setStatus('');
    apiClient.get(path).then(response => {
      if (cancelled) return;
      if (response.data.code !== 0) throw Error(response.data.msg);
      const data = response.data.data; setCount(data.pendingCount || 0);
      if (data.setting) {
        setDelegate([data.setting.delegateId]); setStart(local(new Date(data.setting.startsAt))); setEnd(local(new Date(data.setting.endsAt)));
        setNote(data.setting.note); setStatus(data.setting.status);
      }
    }).catch(err => { if (!cancelled) setError(err.message || '设置加载失败'); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, path]);
  const submit = async (cancel = false) => {
    if (guard.current || loading) return;
    if (!cancel) {
      const duration = new Date(end).getTime() - new Date(start).getTime();
      if (delegate.length !== 1 || !Number.isFinite(duration) || duration < 2 * 3600000 || duration > 7 * 86400000 || new Date(end).getTime() <= Date.now()) {
        setError('请选择接管人及有效时间段，时长最少2小时、最多7天'); return;
      }
    }
    guard.current = true; setBusy(true); setError(''); setSuccess('');
    try {
      const response = cancel ? await apiClient.delete(path) : await apiClient.post(path, { delegateId: delegate[0], startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(), note, transferExisting: transfer });
      if (response.data.code !== 0) throw Error(response.data.msg);
      setStatus(cancel ? 'cancelled' : response.data.data.setting.status); setTransfer(false);
      setSuccess(cancel ? '已取消接管，已移交的待办保持原处理人' : '设置已保存，接管仅在指定时间段内生效');
    } catch (err: any) { setError(err.response?.data?.msg || err.message || '操作失败，请重试'); }
    finally { guard.current = false; setBusy(false); }
  };
  return <Dialog open={open} onClose={() => { if (!busy) onClose(); }} fullWidth maxWidth="sm">
    <DialogTitle>{userName ? `${userName} · 休假接管` : '休假接管'}</DialogTitle>
    <DialogContent dividers><Stack spacing={2}>
      <Chip label={loading ? '加载中' : states[status] || '未设置'} sx={{ alignSelf: 'flex-start' }} color={status === 'active' ? 'success' : 'default'} />
      {error && <Alert severity="error">{error}</Alert>}{success && <Alert severity="success">{success}</Alert>}
      <RemoteUserPicker label="临时处理人" multiple={false} ids={delegate} onChange={setDelegate} disabled={busy || loading} />
      <TextField type="datetime-local" label="开始时间" value={start} onChange={event => setStart(event.target.value)} InputLabelProps={{ shrink: true }} disabled={busy || loading} />
      <TextField type="datetime-local" label="结束时间" value={end} onChange={event => setEnd(event.target.value)} InputLabelProps={{ shrink: true }} helperText="最少2小时，最多7天；可立即生效或预约开始。" disabled={busy || loading} />
      <TextField label="接管说明" value={note} onChange={event => setNote(event.target.value)} inputProps={{ maxLength: 500 }} multiline rows={2} disabled={busy || loading} />
      <FormControlLabel control={<Checkbox checked={transfer} onChange={event => setTransfer(event.target.checked)} disabled={busy || loading} />} label="同时移交现有待办" />
      {transfer && <Alert severity="warning">当前预计涉及 {count} 张待办工单，保存后将在接管开始时移交，实际数量以执行时为准。</Alert>}
      <Typography variant="body2" color="text.secondary">默认仅影响新分配的人工处理任务及子工单草稿。取消或到期不会自动收回已移交待办，不转移管理权限。接管人不能在重叠时间内再次转交他人。</Typography>
    </Stack></DialogContent>
    <DialogActions>
      {['active', 'scheduled'].includes(status) && <Button color="warning" disabled={busy || loading} onClick={() => submit(true)}>取消接管</Button>}
      <Button disabled={busy} onClick={onClose}>关闭</Button><Button variant="contained" disabled={busy || loading} onClick={() => submit()}>{busy ? '处理中…' : '保存设置'}</Button>
    </DialogActions>
  </Dialog>;
}
