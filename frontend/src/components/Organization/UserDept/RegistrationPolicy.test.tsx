import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import RegistrationPolicy from './RegistrationPolicy';
import { getRegistrationPolicy, setRegistrationPolicy } from '../../../services/accountSelfService';
const mockShowMessage = jest.fn();
jest.mock('../../../hooks/useSnackbar', () => ({ __esModule: true, default: () => ({ showMessage: mockShowMessage }) }));
jest.mock('../../../services/accountSelfService', () => ({ getRegistrationPolicy: jest.fn(), setRegistrationPolicy: jest.fn() }));
test('loads disabled registration and persists administrator change', async () => {
  (getRegistrationPolicy as jest.Mock).mockResolvedValue({ code: 0, data: { allowRegistration: false, emailReady: false } });
  (setRegistrationPolicy as jest.Mock).mockResolvedValue({ code: 0 });
  render(<RegistrationPolicy />);
  const toggle = screen.getByRole('checkbox');
  await waitFor(() => expect(toggle).toBeEnabled());
  expect(toggle).not.toBeChecked();
  expect(screen.getByText('禁止用户自主注册')).toBeInTheDocument();
  fireEvent.click(toggle);
  await waitFor(() => expect(setRegistrationPolicy).toHaveBeenCalledWith(true));
  expect(await screen.findByText('允许用户自主注册')).toBeInTheDocument();
});
