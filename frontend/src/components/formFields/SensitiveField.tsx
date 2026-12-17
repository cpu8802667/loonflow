import { Alert, Box, Button, TextField, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { revealSensitiveField } from '../../services/ticket';

export default function SensitiveField({ value, onChange, readonly, designMode, ticketId, fieldKey }: {
  value: any; onChange: (value: string) => void; readonly: boolean; designMode?: boolean; ticketId?: string; fieldKey: string;
}) {
  const [plain, setPlain] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const sequence = useRef(0);
  const stored = !!(value?.sensitiveSet ?? value?.sensitive_set);
  useEffect(() => {
    setPlain(null); setError(''); sequence.current++;
  }, [ticketId, fieldKey, value]);
  useEffect(() => {
    const requests = sequence;
    const hide = () => { setPlain(null); requests.current++; };
    window.addEventListener('blur', hide);
    return () => { requests.current++; window.removeEventListener('blur', hide); };
  }, []);
  useEffect(() => {
    if (plain === null) return;
    const hide = () => { setPlain(null); sequence.current++; };
    const timer = window.setTimeout(hide, 30000);
    return () => { window.clearTimeout(timer); };
  }, [plain]);
  const reveal = async () => {
    if (!ticketId || busy) return;
    const request = ++sequence.current;
    setBusy(true); setError('');
    try {
      const response = await revealSensitiveField(ticketId, fieldKey);
      if (request !== sequence.current) return;
      if (response.code !== 0) { setError(response.msg || '没有查看权限'); return; }
      setPlain(response.data.value);
    } catch { if (request === sequence.current) setError('读取失败，请重试'); }
    finally { setBusy(false); }
  };
  return <Box>
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
      <Button variant="outlined" size="small" disabled={designMode || !stored || busy || !ticketId}
        onClick={() => plain === null ? reveal() : setPlain(null)}>
        {busy ? '校验权限中…' : plain === null ? '•••••• 点击查看' : '隐藏内容'}
      </Button>
      {plain !== null && <Typography sx={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{plain}</Typography>}
      {!stored && <Typography variant="caption" color="text.secondary">{designMode ? '敏感字段：保存加密，查看时校验权限' : '尚未保存敏感内容'}</Typography>}
    </Box>
    {!readonly && !designMode && <TextField type="text" size="small" fullWidth sx={{ mt: 1 }}
      autoComplete="new-password" label={stored ? '填写新值以替换，留空不修改' : '请输入敏感内容'}
      value={typeof value === 'string' ? value : ''}
      inputProps={{ maxLength: 10000 }}
      onChange={event => onChange(event.target.value)} />}
    {plain !== null && <Typography variant="caption" color="text.secondary">30秒后自动隐藏，离开窗口也会隐藏。</Typography>}
    {error && <Alert severity="warning" sx={{ mt: 1 }}>{error}</Alert>}
  </Box>;
}
