import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import TicketCategoryPicker from './TicketCategoryPicker';
import apiClient from '../../services/api';
jest.mock('../../services/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
test('automatically chooses the default even when it is outside the current page', async () => {
  const row = { id: 'default', name: '服务单', prefix: 'SR-', isDefault: true };
  (apiClient.get as jest.Mock).mockResolvedValue({ data: { code: 0, data: { categories: [], total: 0, defaultCategory: row } } });
  const change = jest.fn();
  render(<TicketCategoryPicker onChange={change} />);
  expect(await screen.findByDisplayValue('服务单（SR-）')).toBeInTheDocument();
  await waitFor(() => expect(change).toHaveBeenCalledWith(row));
});
