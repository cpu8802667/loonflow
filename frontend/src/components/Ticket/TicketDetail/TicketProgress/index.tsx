import { PlayArrow, Stop } from '@mui/icons-material';
import { useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Paper, Step, StepButton, Stepper, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { getTicketProgress } from '../../../../services/ticket';
import { ITicketProgressStep } from '../../../../types/ticket';
import ChildNodeProgress from './ChildNodeProgress';

interface Props { ticketId?: string; refreshToken?: number; initialSteps?: ITicketProgressStep[]; }

export default function TicketProgress({ ticketId, refreshToken, initialSteps }: Props) {
  const { t } = useTranslation();
  const [steps, setSteps] = useState<ITicketProgressStep[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(false);
    setSelectedId(null);
    setSteps([]);
    if (!ticketId) {
      setSteps(initialSteps || []); setLoading(!initialSteps);
      return () => { cancelled = true; };
    }
    getTicketProgress(ticketId).then(res => {
      if (cancelled) return;
      if (res.code === 0) setSteps(res.data.steps);
      else setError(true);
    }).catch(() => { if (!cancelled) setError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [ticketId, refreshToken, retry, initialSteps]);

  const selected = steps.find(step => step.id === selectedId);
  if (!loading && !error && steps.length === 0) return null;

  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 }, mb: 0, boxShadow: 'none', borderRadius: 1 }}>
      <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 2 }}>{t('ticket.progress.title')}</Typography>
      {loading ? <Box role="status" aria-label={t('ticket.progress.loading')} sx={{ textAlign: 'center' }}><CircularProgress size={24} /></Box>
        : error ? <Alert severity="warning" action={<Button onClick={() => setRetry(value => value + 1)}>{t('ticket.progress.retry')}</Button>}>{t('ticket.progress.error')}</Alert>
        : <Box sx={{ overflowX: 'auto', overflowY: 'hidden', py: 1, px: 0.5 }}>
          <Stepper nonLinear alternativeLabel activeStep={-1}
            connector={null}
            sx={{ width: '100%', minWidth: steps.length * 144, alignItems: 'flex-start', justifyContent: 'space-between', position: 'relative' }}>
            {steps.length > 1 && <Box aria-hidden="true" sx={{ position: 'absolute', top: 11, left: 72, right: 72, display: 'flex' }}>
              {steps.slice(1).map((step, index) => <Box key={step.id} sx={{ flex: 1, borderTop: '2px solid', borderColor: step.status !== 'pending' && steps[index].status !== 'pending' ? '#1976d2' : '#bdbdbd' }} />)}
            </Box>}
            {steps.map((step, index) => {
              const blue = step.status !== 'pending';
              const connected = blue && index > 0 && steps[index - 1].status !== 'pending';
              return (
                <Step key={step.id} active={step.status === 'current'} completed={step.status === 'visited'}
                  sx={{ minWidth: 144, flex: '0 0 144px', px: 0,
                    '& .MuiStepConnector-line': { borderColor: connected ? '#1976d2' : '#bdbdbd' },
                    '& .MuiStepLabel-label.MuiStepLabel-alternativeLabel': { mt: 1 } }}>
                  <StepButton onClick={() => setSelectedId(step.id)} aria-current={step.status === 'current' ? 'step' : undefined}
                    aria-label={`${step.name} · ${t('ticket.progress.' + step.status)}`}
                    sx={{ m: 0, p: 0, width: '100%', borderRadius: 1, '&:focus-visible': { outline: '2px solid #1976d2' } }}
                    icon={<Box data-testid={`progress-circle-${step.id}`} sx={{ width: 22, height: 22,
                      boxSizing: 'border-box', borderRadius: '50%', border: '2px solid',
                      borderColor: blue ? '#1976d2' : '#bdbdbd', bgcolor: 'background.paper',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      boxShadow: step.status === 'current' ? '0 0 0 3px rgba(25, 118, 210, 0.15)' : 'none' }}>
                      {step.nodeType === 'start' && <PlayArrow sx={{ fontSize: 16, color: blue ? '#1976d2' : '#bdbdbd' }} />}
                      {step.nodeType === 'end' && <Stop sx={{ fontSize: 12, color: blue ? '#1976d2' : '#bdbdbd' }} />}
                    </Box>}>
                    <Typography variant="body2" sx={{ color: blue ? '#1976d2' : 'text.secondary',
                      fontWeight: step.status === 'current' ? 700 : 400, px: 1,
                      whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{step.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{t('ticket.progress.' + step.status)}</Typography>
                  </StepButton>
                </Step>
              );
            })}
          </Stepper>
        </Box>}
      <Dialog open={!!selected} onClose={() => setSelectedId(null)} fullWidth maxWidth="sm" aria-labelledby="ticket-progress-node-title">
        <DialogTitle id="ticket-progress-node-title">{selected?.name}</DialogTitle>
        <DialogContent dividers>
          {selected?.assigneeType === 'childticket' && ticketId ? <ChildNodeProgress ticketId={ticketId} nodeId={selected.id} /> : <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {selected && t('ticket.progress.' + selected.status)} · {t(selected?.assigneeSource === 'configured' ? 'ticket.progress.candidates' : 'ticket.progress.processors')}
          </Typography>
          {selected?.processors.map(person => <Box key={person.id} sx={{ mb: 2, p: 2, bgcolor: 'action.hover', borderRadius: 1, overflowWrap: 'anywhere' }}>
            <Typography fontWeight={600}>{person.name}{person.alias ? ` (${person.alias})` : ''}</Typography>
            {!!person.delegatedFor?.length && <Typography variant="body2" color="primary">休假接管：代{person.delegatedFor.join('、')}处理</Typography>}
            <Typography variant="body2">{t('ticket.progress.phone')}：{person.phone || t('ticket.progress.empty')}</Typography>
            <Typography variant="body2">{t('ticket.progress.email')}：{person.email || t('ticket.progress.empty')}</Typography>
          </Box>)}
          {selected?.processors.length === 0 && <Typography color="text.secondary">{t('ticket.progress.noProcessors')}</Typography>}
          {!!selected && selected.processorCount > 3 && <Typography variant="caption" color="text.secondary">{t('ticket.progress.topThree', { count: selected.processorCount })}</Typography>}
          </>}
        </DialogContent>
        <DialogActions><Button onClick={() => setSelectedId(null)}>{t('ticket.progress.close')}</Button></DialogActions>
      </Dialog>
    </Paper>
  );
}
