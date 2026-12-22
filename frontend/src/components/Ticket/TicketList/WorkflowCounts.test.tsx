import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TicketList from './index';
import { getTicketList } from '../../../services/ticket';
const t = (key: string) => key;
const mockShowMessage = jest.fn();
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t }) }));
jest.mock('../../../i18n', () => ({ __esModule: true, default: { t: (key: string) => key } }));
jest.mock('../../../hooks/useSnackbar', () => ({ __esModule: true, default: () => ({ showMessage: mockShowMessage }) }));
jest.mock('../../commonComponents/RemoteUserPicker', () => () => null);
jest.mock('./FlowOverview', () => () => null);
jest.mock('./FieldSearch', () => (props: { workflowId?: string }) => <div data-testid="field-search" data-workflow-id={props.workflowId} />);
jest.mock('../../../services/workflow', () => ({ getSimpleWorkflowList: async () => ({ code: 0, data: {
  workflowInfoList: ['A', 'B', 'C'].map(id => ({ id: `basic-${id}`, workflowId: id, name: id, description: '' }))
} }) }));
jest.mock('../../../services/ticket', () => ({ getTicketList: jest.fn(), batchCloseTickets: jest.fn() }));

test('pending workflow options display full counts including zero and historical workflow types', async () => {
  (getTicketList as jest.Mock).mockResolvedValue({ code: 0, data: { total: 7, ticketList: [], workflowCounts: [
    { workflowId: 'A', name: 'A', pendingCount: 4 }, { workflowId: 'B', name: 'B', pendingCount: 2 },
    { workflowId: 'old', name: '历史流程', pendingCount: 1 }
  ] } });
  render(<MemoryRouter><TicketList category="duty" /></MemoryRouter>);
  await waitFor(() => expect(getTicketList).toHaveBeenCalled());
  const input = screen.getByRole('combobox', { name: '工作流' });
  fireEvent.mouseDown(input);
  expect(await screen.findByRole('option', { name: 'A（4）' })).toBeTruthy();
  expect(screen.getByRole('option', { name: 'B（2）' })).toBeTruthy();
  expect(screen.getByRole('option', { name: 'C（0）' })).toBeTruthy();
  fireEvent.click(screen.getByRole('option', { name: 'A（4）' }));
  await waitFor(() => expect(getTicketList).toHaveBeenLastCalledWith(expect.objectContaining({ workflowId: 'A', page: 0 })));
  expect(screen.getByTestId('field-search').getAttribute('data-workflow-id')).toBe('A');
  fireEvent.mouseDown(input);
  fireEvent.click(screen.getByRole('option', { name: '历史流程（1）' }));
  await waitFor(() => expect(getTicketList).toHaveBeenLastCalledWith(expect.objectContaining({ workflowId: 'old', page: 0 })));
});
