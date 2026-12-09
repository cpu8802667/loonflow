import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import FlowOverview from './FlowOverview';
import { getTicketFlowOverview } from '../../../services/ticket';
jest.mock('../../../services/ticket', () => ({ getTicketFlowOverview: jest.fn() }));
jest.mock('../../Workflow/WorkflowProcess', () => ({ __esModule: true, default: ({ selectedNodeIds, simpleViewMode }: any) => <div>Current: {selectedNodeIds.join(',')} / {String(simpleViewMode)}</div> }));
test('loads workflow summary, passes current nodes to read-only graph and closes', async () => {
  (getTicketFlowOverview as jest.Mock).mockResolvedValue({ code: 0, data: {
    ticketId: 'ticket', workflowName: 'Example', title: 'Request', versionName: 'v1', actState: 'on-going',
    createdAt: '2026-12-09T01:00:00Z', endedAt: null, elapsedSeconds: 3660,
    progress: 33, completedNodes: 1, totalNodes: 3, administrators: [{ id: 'admin', name: 'Alice', alias: '', phone: '123', email: 'a@example.com' }],
    currentNodeIds: ['review'], currentNodeNames: ['Review'], processSchema: { nodeInfoList: [], edgeInfoList: [] },
  } });
  const close = jest.fn();
  render(<FlowOverview ticketId="ticket" onClose={close} />);
  expect(await screen.findByText('33%')).toBeInTheDocument();
  expect(screen.getByText('Current: review / true')).toBeInTheDocument();
  expect(screen.getByText('Alice')).toBeInTheDocument();
  expect(screen.getByText('0天 1小时 1分')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '关闭流程图' }));
  expect(close).toHaveBeenCalledTimes(1);
});
