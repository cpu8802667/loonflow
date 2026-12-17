import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import TicketFlowHistory from './index';
import { getTicketFlowHistory, saveForceEditHistory } from '../../../../services/ticket';
const t = (key: string) => key;
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t }) }));
jest.mock('../../../../services/ticket', () => ({ getTicketFlowHistory: jest.fn(), saveForceEditHistory: jest.fn() }));
jest.mock('../../../commonComponents/RemoteUserPicker', () => () => null);
beforeEach(() => {
  (getTicketFlowHistory as jest.Mock).mockResolvedValue({ code: 0, data: { ticketFlowHistoryList: [{
    id: 'history', revision: 'rev', nodeInfo: { name: '审批' }, processorInfo: { processorType: 'user', processor: 'user', processorName: '张三' },
    createdAt: '2026-12-16T10:00:00+08:00', actionName: '同意', comment: '原意见', actionType: 'accept'
  }] } });
  (saveForceEditHistory as jest.Mock).mockResolvedValue({ code: 0 });
});
test('only shows edit controls for superadmin capability and submits a separate history edit', async () => {
  const { rerender } = render(<TicketFlowHistory ticketId="ticket" />);
  await screen.findByText('原意见');
  expect(screen.queryByText('强制编辑')).toBeNull();
  rerender(<TicketFlowHistory ticketId="ticket" canEdit />);
  fireEvent.click(screen.getByText('强制编辑'));
  fireEvent.change(screen.getByLabelText('处理意见'), { target: { value: '修正意见' } });
  fireEvent.change(screen.getByLabelText(/强制编辑原因/), { target: { value: '修正记录' } });
  fireEvent.click(screen.getByText('保存修改'));
  await waitFor(() => expect(saveForceEditHistory).toHaveBeenCalledWith('ticket', 'history', {
    revision: 'rev', reason: '修正记录', changes: { comment: '修正意见' } }));
});
