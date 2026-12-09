import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import NotificationTestDialog from './NotificationTestDialog';
import { testNotification } from '../../../services/notification';
jest.mock('../../../services/notification', () => ({ testNotification: jest.fn() }));
test('preview does not send and gated live button remains disabled', async () => {
  (testNotification as jest.Mock).mockResolvedValue({ code: 0, msg: '仅预览', data: { channelName: 'App', platform: 'wecom', appId: 'corp', receiver: 'my-id', text: 'Test', count: 1, liveTestEnabled: false } });
  render(<NotificationTestDialog id="channel" close={() => {}} />);
  fireEvent.change(screen.getByLabelText(/接收人平台ID/), { target: { value: 'my-id' } });
  fireEvent.click(screen.getByRole('button', { name: '预览测试' }));
  expect(await screen.findByText('发送次数：1 条')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByRole('button', { name: '确认发送1条' })).toBeDisabled();
  await waitFor(() => expect(testNotification).toHaveBeenCalledTimes(1));
  expect(testNotification).toHaveBeenCalledWith('channel', expect.objectContaining({ mode: 'preview' }));
});
