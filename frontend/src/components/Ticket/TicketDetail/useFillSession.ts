import { useEffect, useRef } from 'react';
import apiClient from '../../../services/api';

export default function useFillSession(workflowId?: string, versionId?: string, enabled?: boolean, ticketId?: string) {
  const session = useRef<string>();
  useEffect(() => {
    session.current = undefined;
    if (!workflowId || !versionId || !enabled) return;
    let stopped = false, sequence = 0, activeAt = 0, busy = false;
    const activity = () => { activeAt = Date.now(); };
    const heartbeat = async () => {
      if (!session.current || busy) return;
      busy = true;
      try {
        await apiClient.post('/api/v1.0/tickets/fill_session', { sessionId: session.current, sequence: ++sequence,
          active: document.visibilityState === 'visible' && document.hasFocus() && Date.now()-activeAt <= 60000 });
      } catch { /* Telemetry must not prevent saving or approval. */ }
      finally { busy = false; }
    };
    apiClient.post('/api/v1.0/tickets/fill_session', { workflowId, versionId, ticketId }).then(response => {
      if (!stopped && response.data.code === 0) { session.current = response.data.data.sessionId; sequence = response.data.data.sequence; }
    }).catch(() => {});
    document.addEventListener('input', activity);
    document.addEventListener('pointerdown', activity);
    document.addEventListener('keydown', activity);
    const timer = window.setInterval(heartbeat, 30000);
    return () => { stopped = true; session.current = undefined; window.clearInterval(timer);
      document.removeEventListener('input', activity); document.removeEventListener('pointerdown', activity); document.removeEventListener('keydown', activity); };
  }, [workflowId, versionId, enabled, ticketId]);
  return session;
}
