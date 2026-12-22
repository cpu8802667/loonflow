import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import TimingRunConsole from './TimingRunConsole';

test('shows actual counts and timestamped success logs in Beijing time', () => {
  render(<TimingRunConsole job={{ taskId: 'run', state: 'success', result: {
    taskId: 'run', collected: 2, succeeded: 2, failed: 0, pending: 0, daysCompleted: 3, daysFailed: 0, dailyRows: 4,
    startedAt: '2026-12-20T08:00:00Z', finishedAt: '2026-12-20T08:00:01Z', durationSeconds: 1,
    logs: [{ at: '2026-12-20T08:00:01Z', level: 'SUCCESS', message: '任务执行成功。' }]
  } }} />);
  expect(screen.getByRole('region', { name: '最近一次运行结果' })).toBeInTheDocument();
  expect(screen.getByText('采集 2 条节点计时明细')).toBeInTheDocument();
  expect(screen.getByText('明细成功 2 条 / 失败 0 条 / 待处理 0 条')).toBeInTheDocument();
  expect(screen.getByRole('log')).toHaveTextContent('16:00:01');
  expect(screen.getByRole('log')).toHaveTextContent('[SUCCESS] 任务执行成功。');
});

test('separates daily failures from successful node calculations', () => {
  render(<TimingRunConsole job={{ taskId: 'fail', state: 'failed', result: {
    taskId: 'fail', collected: 2, succeeded: 2, failed: 0, pending: 0, daysCompleted: 1, daysFailed: 1, dailyRows: 2,
    logs: [{ at: '2026-12-20T08:00:00Z', level: 'ERROR', message: '日报汇总失败。' }]
  } }} />);
  expect(screen.getByText('失败')).toBeInTheDocument();
  expect(screen.getByText('明细成功 2 条 / 失败 0 条 / 待处理 0 条')).toBeInTheDocument();
  expect(screen.getByText('日报成功 1 天 / 失败 1 天，生成 2 条汇总行')).toBeInTheDocument();
  expect(screen.getByRole('log')).toHaveTextContent('[ERROR] 日报汇总失败。');
});

test('new queued task does not present the previous task counts as its own', () => {
  render(<TimingRunConsole job={{ taskId: 'new', state: 'queued', result: {
    taskId: 'old', visits: 999, collected: 999, succeeded: 999, logs: [{ level: 'SUCCESS', message: '旧任务成功' }]
  } }} />);
  expect(screen.queryByText(/999/)).not.toBeInTheDocument();
  expect(screen.getByRole('log')).toHaveTextContent('当前任务等待更新运行日志');
});

test('never-run task has an explicit empty state', () => {
  render(<TimingRunConsole job={{ state: 'idle', result: {} }} />);
  expect(screen.getByRole('log')).toHaveTextContent('尚无运行记录');
});
