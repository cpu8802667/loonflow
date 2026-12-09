import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import NotificationDialog from './NotificationDialog';
import { addNotification } from '../../../services/notification';
const mockShowMessage = jest.fn();
jest.mock('../../../hooks/useSnackbar', () => ({ __esModule: true, default: () => ({ showMessage: mockShowMessage }) }));
jest.mock('../../../services/notification', () => ({ addNotification: jest.fn(), getNotificationDetail: jest.fn(), updateNotification: jest.fn() }));
test('supports enterprise app configuration with AgentId and optional description', async () => {
  (addNotification as jest.Mock).mockResolvedValue({ code: 0 });
  const close = jest.fn();
  render(<NotificationDialog open onClose={close} />);
  fireEvent.change(screen.getByLabelText(/名称/), { target: { value: 'My app' } });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: /类型/ }));
  fireEvent.click(screen.getByRole('option', { name: '企业微信企业应用' }));
  expect(screen.getByLabelText(/名称/)).toHaveValue('My app');
  fireEvent.change(screen.getByLabelText(/企业ID/), { target: { value: 'corp' } });
  fireEvent.change(screen.getByLabelText(/AgentId/), { target: { value: '10001' } });
  fireEvent.change(screen.getByLabelText(/应用Secret/), { target: { value: 'secret' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(addNotification).toHaveBeenCalledWith(expect.objectContaining({
    type: 'wecom', description: '', extra: expect.objectContaining({ wcAgentId: '10001', enabled: false }),
  })));
  await waitFor(() => expect(close).toHaveBeenCalled());
});
