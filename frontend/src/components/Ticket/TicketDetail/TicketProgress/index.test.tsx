import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import TicketProgress from './index';
import { getTicketProgress } from '../../../../services/ticket';

jest.mock('../../../../services/ticket', () => ({ getTicketProgress: jest.fn() }));
jest.mock('./ChildNodeProgress', () => () => null);
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const load = getTicketProgress as jest.Mock;
const person = { id: 'user', name: 'Alice', alias: '', phone: '123456', email: 'alice@example.com' };

beforeEach(() => load.mockReset());

test('shows actual statuses, opens node contacts and closes the dialog', async () => {
  load.mockResolvedValue({ code: 0, data: { steps: [
    { id: 'a', name: 'Submitted', status: 'visited', assigneeSource: 'actual', processors: [person], processorCount: 1 },
    { id: 'b', name: 'Approval', status: 'current', assigneeSource: 'actual', processors: [person], processorCount: 1 },
    { id: 'c', name: 'Finish', status: 'pending', assigneeSource: 'configured', processors: [], processorCount: 0 },
  ] } });
  render(<TicketProgress ticketId="ticket" />);
  const current = await screen.findByRole('button', { name: 'Approval · ticket.progress.current' });
  expect(current).toHaveAttribute('aria-current', 'step');
  expect(screen.getByTestId('progress-circle-b')).toBeEmptyDOMElement();
  expect(screen.getByTestId('progress-circle-c')).toBeEmptyDOMElement();
  expect(screen.getByRole('button', { name: 'Finish · ticket.progress.pending' })).toBeEnabled();
  fireEvent.click(current);
  expect(await screen.findByRole('dialog')).toHaveTextContent('Approval');
  expect(screen.getByRole('dialog')).toHaveTextContent('alice@example.com');
  expect(screen.getByRole('dialog')).toHaveTextContent('123456');
  fireEvent.click(screen.getByRole('button', { name: 'ticket.progress.close' }));
});

test('renders nothing when the server filters all nodes', async () => {
  load.mockResolvedValue({ code: 0, data: { steps: [] } });
  render(<TicketProgress ticketId="hidden" />);
  await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
  expect(screen.queryByText('ticket.progress.title')).not.toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('can retry after a failed request', async () => {
  load.mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce({ code: 0, data: { steps: [
      { id: 'a', name: 'Recovered', status: 'pending', assigneeSource: 'configured', processors: [], processorCount: 0 },
    ] } });
  render(<TicketProgress ticketId="ticket" />);
  fireEvent.click(await screen.findByRole('button', { name: 'ticket.progress.retry' }));
  expect(await screen.findByRole('button', { name: 'Recovered · ticket.progress.pending' })).toBeInTheDocument();
});


test('previews current and future nodes before ticket creation without requesting a ticket', async () => {
  render(<TicketProgress initialSteps={[
    { id: 'start', name: 'Apply', status: 'current', assigneeSource: 'configured', processors: [person], processorCount: 1 },
    { id: 'future', name: 'Review', status: 'pending', assigneeSource: 'configured', processors: [], processorCount: 0 },
  ]} />);
  expect(await screen.findByRole('button', { name: 'Review · ticket.progress.pending' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Apply · ticket.progress.current' })).toHaveAttribute('aria-current', 'step');
  expect(load).not.toHaveBeenCalled();
});
