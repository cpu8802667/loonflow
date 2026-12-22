import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import useFillSession from './useFillSession';
import apiClient from '../../../services/api';
jest.mock('../../../services/api', () => ({ __esModule: true, default: { post: jest.fn() } }));
function Form({ enabled = true }) { useFillSession('flow', 'version', enabled); return <input aria-label="内容" />; }

afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test('only collects heartbeats while filling and after recent activity', async () => {
  jest.useFakeTimers();
  jest.spyOn(document, 'hasFocus').mockReturnValue(true);
  (apiClient.post as jest.Mock).mockResolvedValue({ data: { code: 0, data: { sessionId: 'session', sequence: 0 } } });
  const { rerender } = render(<Form enabled={false} />);
  expect(apiClient.post).not.toHaveBeenCalled();
  rerender(<Form />);
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(1));
  fireEvent.input(screen.getByLabelText('内容'), { target: { value: '申请' } });
  await act(async () => { jest.advanceTimersByTime(30000); });
  expect(apiClient.post).toHaveBeenLastCalledWith('/api/v1.0/tickets/fill_session', { sessionId: 'session', sequence: 1, active: true });
  for (let index = 0; index < 3; index++) {
    await act(async () => { jest.advanceTimersByTime(30000); });
  }
  expect(apiClient.post).toHaveBeenLastCalledWith('/api/v1.0/tickets/fill_session', expect.objectContaining({ active: false }));
});
