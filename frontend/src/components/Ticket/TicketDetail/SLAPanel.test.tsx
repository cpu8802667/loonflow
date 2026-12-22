import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SLAPanel from './SLAPanel';
import apiClient from '../../../services/api';
jest.mock('../../../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

test('suspends the selected visit with a permitted reason and can resume it', async () => {
  let held = false;
  const changed = jest.fn();
  (apiClient.get as jest.Mock).mockImplementation(() => Promise.resolve({ data: { code: 0, data: {
    binding: 'bound', service: { name: '虚机', revision: 1, policy: { name: '7×24' }, pauseReasons: ['等待资料'], allowTicketHold: false },
    metrics: [], actions: [{ visitId: 'visit', nodeName: '初审', held }], holds: []
  } } }));
  (apiClient.post as jest.Mock).mockImplementation((_url, data) => { held = data.operation === 'suspend'; return Promise.resolve({ data: { code: 0 } }); });
  render(<SLAPanel ticketId="ticket" onChanged={changed} />);
  fireEvent.click(await screen.findByRole('button', { name: '挂起 · 初审' }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '挂起原因' }));
  fireEvent.click(await screen.findByRole('option', { name: '等待资料' }));
  fireEvent.click(screen.getByRole('button', { name: '确认挂起' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/api/v1.0/tickets/ticket/sla', expect.objectContaining({ operation: 'suspend', visitId: 'visit', reason: '等待资料', scope: 'branch' })));
  fireEvent.click(await screen.findByRole('button', { name: '恢复处理 · 初审' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenLastCalledWith('/api/v1.0/tickets/ticket/sla', { operation: 'resume', visitId: 'visit' }));
  expect(changed).toHaveBeenCalled();
});

test('missing SLA configuration is explicit and never presented as met', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ data: { code: 0, data: { binding: 'unconfigured', message: '提交时没有适用的SLA服务目录', actions: [], holds: [], metrics: [] } } });
  render(<SLAPanel ticketId="ticket" />);
  expect(await screen.findByText('提交时没有适用的SLA服务目录')).toBeInTheDocument();
  expect(screen.queryByText('达标')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /挂起 ·/ })).not.toBeInTheDocument();
});
