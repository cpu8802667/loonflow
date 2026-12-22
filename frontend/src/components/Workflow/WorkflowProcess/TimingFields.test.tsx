import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import TimingFields from './TimingFields';
import apiClient from '../../../services/api';
jest.mock('../../../services/api', () => ({ __esModule: true, default: { get: jest.fn() } }));

test('start category is fixed and its service policy defines the workflow default', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ data: { code: 0, data: { rules: [
    { kind: 'category', code: 'application', name: '申请', enabled: true },
    { kind: 'policy', code: '8x5', name: '5×8', revision: 1, enabled: true }
  ] } } });
  const change = jest.fn();
  render(<TimingFields properties={{ type: 'start' }} onChange={change} />);
  expect(await screen.findByText('申请')).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: '节点业务分类' })).toHaveAttribute('aria-disabled', 'true');
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '工作流默认服务方案' }));
  fireEvent.click(await screen.findByRole('option', { name: '5×8 · v1' }));
  expect(change).toHaveBeenCalledWith('timingPolicy', '8x5');
});


test('hold permissions belong to processing nodes and remain disabled by default', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ data:{ code:0, data:{ rules:[] } } });
  const change = jest.fn();
  const { rerender } = render(<TimingFields properties={{ type:'normal' }} onChange={change} />);
  expect(screen.getByRole('checkbox', { name:'允许挂起' })).not.toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', { name:'允许挂起' }));
  expect(change).toHaveBeenCalledWith('allowHold', true);
  rerender(<TimingFields properties={{ type:'normal', allowHold:true }} onChange={change} />);
  fireEvent.click(screen.getByRole('checkbox', { name:/允许整单挂起/ }));
  expect(change).toHaveBeenCalledWith('allowWholeHold', true);
  rerender(<TimingFields properties={{ type:'end' }} onChange={change} />);
  expect(screen.queryByRole('checkbox', { name:'允许挂起' })).not.toBeInTheDocument();
});
