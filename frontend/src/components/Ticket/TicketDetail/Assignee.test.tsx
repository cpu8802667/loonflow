import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import TicketDetail from './index';
import { getUserOptions } from '../../../services/user';
import { handleTicket, getTicketDetailAdminActions } from '../../../services/ticket';
const mockMessage = jest.fn();
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../../../hooks/useSnackbar', () => ({ __esModule: true, default: () => ({ showMessage: mockMessage }) }));
jest.mock('../../SidebarState', () => ({ useFocusedSidebar: () => {} }));
jest.mock('./ChildTickets', () => () => null);
jest.mock('./FormFields', () => () => null);
jest.mock('./TicketProgress', () => () => null);
jest.mock('./TicketFlowHistory', () => () => null);
jest.mock('./WorkflowDiagram', () => () => null);
jest.mock('../../../services/user', () => ({ getUserOptions: jest.fn() }));
jest.mock('../../../services/workflow', () => ({}));
jest.mock('../../../services/ticket', () => ({
  getTicketDetailForm: async () => ({ code: 0, data: { formSchema: { componentInfoList: [] } } }),
  getTicketDetailActions: async () => ({ code: 0, data: { actions: [] } }),
  getTicketDetailAdminActions: jest.fn().mockResolvedValue({ code: 0, data: { actions: [{ id: 'force', type: 'force_forward' }], actionBaseNodeId: 'node' } }),
  handleTicket: jest.fn().mockResolvedValue({ code: 0, data: { ticketId: 'ticket' } }),
}));

beforeEach(() => {
  (getTicketDetailAdminActions as jest.Mock).mockResolvedValue({ code: 0, data: {
    actions: [{ id: 'force', type: 'force_forward' }], actionBaseNodeId: 'node' } });
});

test('force forward loads people on open and submits selected user', async () => {
  (handleTicket as jest.Mock).mockResolvedValue({ code: 0, data: { ticketId: 'ticket' } });
  (getUserOptions as jest.Mock).mockResolvedValue({ code: 0, data: { userInfoList: [{ id: 'user', name: 'cuipeng', alias: '崔鹏' }] } });
  render(<TicketDetail ticketId="ticket" />);
  fireEvent.click(await screen.findByText('ticket.actionName.force_forward'));
  fireEvent.click(screen.getByText('common.submit'));
  expect(handleTicket).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/干预原因/), { target: { value: '处理人休假，重新指派' } });
  const input = screen.getByRole('combobox');
  fireEvent.mouseDown(input);
  await waitFor(() => expect(getUserOptions).toHaveBeenCalledWith('', 1, '', expect.any(AbortSignal)));
  fireEvent.click(await screen.findByRole('option', { name: 'cuipeng(崔鹏)' }));
  fireEvent.click(screen.getByText('common.submit'));
  await waitFor(() => expect(handleTicket).toHaveBeenCalledWith(expect.objectContaining({
    actionType: 'force_forward', actionProps: expect.objectContaining({ targetAssigneeId: 'user', nodeId: 'node' }),
  })));
});

test('force assignment allows selecting a target node independently of the current node', async () => {
  (handleTicket as jest.Mock).mockClear();
  (getTicketDetailAdminActions as jest.Mock).mockResolvedValueOnce({ code: 0, data: {
    actions: [{ id: 'force', type: 'force_forward', props: { activeNodes: [{ id: 'node', name: '当前审批' }],
      targetNodes: [{ id: 'node', name: '当前审批' }, { id: 'start', name: '开始' }] } }], actionBaseNodeId: 'node' } });
  (getUserOptions as jest.Mock).mockResolvedValue({ code: 0, data: { userInfoList: [{ id: 'user', name: 'cuipeng', alias: '崔鹏' }] } });
  render(<TicketDetail ticketId="ticket" />);
  fireEvent.click(await screen.findByText('ticket.actionName.force_forward'));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: /目标节点/ }));
  fireEvent.click(await screen.findByRole('option', { name: '开始' }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'ticket.selectAssignee' }));
  fireEvent.click(await screen.findByRole('option', { name: 'cuipeng(崔鹏)' }));
  fireEvent.change(screen.getByLabelText(/干预原因/), { target: { value: '退回开始重新填写' } });
  fireEvent.click(screen.getByText('common.submit'));
  await waitFor(() => expect(handleTicket).toHaveBeenCalledWith(expect.objectContaining({
    actionType: 'force_forward', actionProps: expect.objectContaining({ nodeId: 'node', targetNodeId: 'start', targetAssigneeId: 'user' }),
  })));
});
