import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import AccountSelfService from './AccountSelfService';
import { completeAccountAction, requestAccountCode } from '../../services/accountSelfService';
jest.mock('../../services/accountSelfService', () => ({ completeAccountAction: jest.fn(), requestAccountCode: jest.fn() }));
test('submits verified registration and waits for success', async () => {
  (requestAccountCode as jest.Mock).mockResolvedValue({ code: 0, msg: '已发送' });
  (completeAccountAction as jest.Mock).mockResolvedValue({ code: 0 });
  const success = jest.fn();
  render(<AccountSelfService mode="register" emailReady close={() => {}} onSuccess={success} />);
  fireEvent.change(screen.getByLabelText(/姓名/), { target: { value: 'Tester' } });
  fireEvent.change(screen.getByLabelText(/^邮箱\s*\*?$/), { target: { value: 'test@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: '发送验证码' }));
  await waitFor(() => expect(requestAccountCode).toHaveBeenCalledWith('test@example.com', 'register'));
  fireEvent.change(screen.getByLabelText(/邮箱验证码/), { target: { value: '123456' } });
  fireEvent.change(screen.getByLabelText(/新密码/), { target: { value: 'SafeNewPassword-942!' } });
  fireEvent.change(screen.getByLabelText(/确认密码/), { target: { value: 'SafeNewPassword-942!' } });
  await waitFor(() => expect(screen.getByRole('button', { name: '注册', exact: true })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: '注册', exact: true }));
  await waitFor(() => expect(success).toHaveBeenCalledWith('test@example.com'));
});
test('explains missing SMTP and disables code sending and reset', () => {
  render(<AccountSelfService mode="reset" emailReady={false} close={() => {}} onSuccess={() => {}} />);
  expect(screen.getByText(/邮件服务尚未配置/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '发送验证码' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '重置密码', exact: true })).toBeDisabled();
});
