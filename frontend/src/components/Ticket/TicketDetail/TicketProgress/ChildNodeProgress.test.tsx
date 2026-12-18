import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import ChildNodeProgress from './ChildNodeProgress';
import apiClient from '../../../../services/api';
jest.mock('../../../../services/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
test('shows batch completion and the people responsible for submitting a child draft', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ data: { code: 0, data: { batches: [{ nodeId: 'node', active: true, tasks: [
    { key: 'vm', title: '应用虚机', workflowName: '虚机申请', state: 'draft', ticketId: 'child', pendingCount: 1, currentNodes: ['开始'], pendingPeople: [{ name: '张三', email: 'checker@example.com' }] },
    { key: 'dns', name: 'DNS', state: 'finished' }
  ] }] } } });
  render(<ChildNodeProgress ticketId="parent" nodeId="node" />);
  expect(await screen.findByText('当前批次 · 已终结 1/2')).toBeInTheDocument();
  expect(screen.getByText('应用虚机')).toBeInTheDocument();
  expect(screen.getByText('待补充提交人员（1 人）')).toBeInTheDocument();
  expect(screen.getByText('张三')).toBeInTheDocument();
});
