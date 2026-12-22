import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import TimingSettings from './TimingSettings';
import apiClient from '../../services/api';
jest.mock('../../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

test('can pause periodic summaries without invoking a summary run', async () => {
  const response = (enabled: boolean) => ({ data: { code: 0, data: { rules: [], job: {
    enabled, intervalMinutes: 60, useLatestRules: false, state: 'running', result: {}
  } } } });
  (apiClient.get as jest.Mock).mockResolvedValueOnce(response(true)).mockResolvedValue(response(false));
  (apiClient.post as jest.Mock).mockResolvedValue({ data: { code: 0 } });
  render(<TimingSettings />);
  const pause = await screen.findByRole('button', { name: '停用定时统计' });
  expect(pause).toBeEnabled();
  fireEvent.click(pause);
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/api/v1.0/manage/timing', {
    operation: 'toggle_job', enabled: false
  }));
  expect(await screen.findByText('定时统计已停用')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '启用定时统计' })).toBeEnabled();
});

test('usage instructions open in a dialog', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ data: { code: 0, data: { rules: [] } } });
  render(<TimingSettings />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '使用说明' }));
  expect(screen.getByRole('dialog', { name: '统计任务使用说明' })).toBeInTheDocument();
  expect(screen.getByText(/原始流转时间仍正常记录/)).toBeInTheDocument();
});

test('category can be disabled directly from its list row', async () => {
  const response = (enabled: boolean) => ({ data: { code: 0, data: { rules: [{ kind: 'category', code: 'approval', name: '审批', enabled, revision: 1, data: {} }] } } });
  (apiClient.get as jest.Mock).mockResolvedValueOnce(response(true)).mockResolvedValue(response(false));
  (apiClient.post as jest.Mock).mockResolvedValue({ data: { code: 0 } });
  render(<TimingSettings />);
  fireEvent.click(await screen.findByRole('button', { name: '停用' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/api/v1.0/manage/timing', expect.objectContaining({
    kind: 'category', code: 'approval', revision: 1, enabled: false
  })));
  expect(await screen.findByText('已停用')).toBeInTheDocument();
});

test('calendar dates remain values when saving a new revision', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ data: { code: 0, data: { rules: [{ kind: 'policy', code: 'company', name: '公司日历', enabled: true, revision: 1,
    data: { timezone: 'Asia/Shanghai', weekdays: [0, 1, 2, 3, 4], slots: [['09:00', '17:00']], exceptions: [{ date: '2026-12-21', slots: [] }] }
  }] } } });
  (apiClient.post as jest.Mock).mockResolvedValue({ data: { code: 0 } });
  render(<TimingSettings />);
  fireEvent.click(screen.getByRole('tab', { name: '服务时间与工作日历' }));
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }));
  expect(screen.getByLabelText('日期')).toHaveValue('2026-12-21');
  fireEvent.click(screen.getByRole('button', { name: '保存新版本' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/api/v1.0/manage/timing', expect.objectContaining({
    data: expect.objectContaining({ exceptions: [{ date: '2026-12-21', slots: [] }] })
  })));
});

test('automatically refreshes running result without resetting unsaved schedule fields', async () => {
  jest.useFakeTimers();
  try {
    const job = { enabled: true, intervalMinutes: 60, useLatestRules: false, state: 'running', taskId: 'poll', result: {} };
    (apiClient.get as jest.Mock).mockImplementation((_url, options) => Promise.resolve({ data: { code: 0, data: options?.params?.runtimeOnly
      ? { job: { ...job, state: 'success', result: { taskId: 'poll', collected: 3, succeeded: 3, failed: 0,
        logs: [{ at: '2026-12-20T08:00:00Z', level: 'SUCCESS', message: '统计完成' }] } } }
      : { rules: [], job } } }));
    render(<TimingSettings />);
    await screen.findByRole('button', { name: '停用定时统计' });
    fireEvent.click(screen.getByRole('tab', { name: '任务调度' }));
    fireEvent.change(screen.getByLabelText('汇总周期（分钟）'), { target: { value: '120' } });
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(apiClient.get).toHaveBeenLastCalledWith('/api/v1.0/manage/timing', { params: { runtimeOnly: true } });
    expect(screen.getByRole('log')).toHaveTextContent('统计完成');
    expect(screen.getByLabelText('汇总周期（分钟）')).toHaveValue(120);
    const calls = (apiClient.get as jest.Mock).mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(apiClient.get).toHaveBeenCalledTimes(calls);
  } finally { jest.useRealTimers(); }
});
