import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import HistoryAutofill from './HistoryAutofill';
import apiClient from '../../../services/api';
jest.mock('../../../services/api', () => ({ __esModule: true, default: { get: jest.fn() } }));

test('chooses a same-version source and fills only after explicit apply', async () => {
  const apply = jest.fn();
  (apiClient.get as jest.Mock).mockImplementation((_url, options) => Promise.resolve({ data: { code: 0, data: options.params.sourceId ? {
    source: { id: 'old', sn: 'SR-202612190001', title: '历史资源申请' }, fields: [{ key: 'custom_field_cpu', name: 'CPU数量', value: 4 }], skipped: ['电话']
  } : { items: [{ id: 'old', sn: 'SR-202612190001', title: '历史资源申请', createdAt: '2026-12-19T10:00:00' }], total: 1 } } }));
  render(<HistoryAutofill workflowId="flow" versionId="v1" onApply={apply} />);
  fireEvent.click(screen.getByRole('button', { name: '一键代填' }));
  expect(await screen.findByText('历史资源申请')).toBeInTheDocument();
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '选择' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '填入表单' })).toBeEnabled());
  expect(apiClient.get).toHaveBeenLastCalledWith('/api/v1.0/tickets/autofill', { params: { workflowId: 'flow', versionId: 'v1', sourceId: 'old' } });
  expect(screen.getByText(/需手动填写：电话/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '填入表单' }));
  expect(apply).toHaveBeenCalledWith([{ key: 'custom_field_cpu', name: 'CPU数量', value: 4 }], false);
});

test('errors keep apply disabled', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ data: { code: -1, msg: '无查看权限' } });
  render(<HistoryAutofill workflowId="flow" versionId="v1" onApply={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '一键代填' }));
  expect(await screen.findByText('无查看权限')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '填入表单' })).toBeDisabled();
});
