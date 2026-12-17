import { fireEvent, render, screen } from '@testing-library/react';
import TicketDetailPage from './index';
const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({ useParams: () => ({ ticketId: 'ticket' }), useNavigate: () => mockNavigate }));
jest.mock('../TicketDetail', () => ({ __esModule: true, default: ({ onTicketHandledChange }: any) => <>
  <button onClick={() => onTicketHandledChange('ticket', 'agree')}>Approve</button>
  <button onClick={() => onTicketHandledChange('ticket', 'add_comment')}>Comment</button>
  <button onClick={() => onTicketHandledChange('ticket', 'save_draft')}>Save</button>
  <button onClick={() => onTicketHandledChange('ticket', 'force_forward')}>Assign</button>
</> }));
beforeEach(() => mockNavigate.mockReset());
test('returns to pending list after approval', () => {
  render(<TicketDetailPage />);
  fireEvent.click(screen.getByText('Approve'));
  expect(mockNavigate).toHaveBeenCalledWith('/ticket/duty');
});
test('keeps detail open after saving or commenting', () => {
  render(<TicketDetailPage />);
  fireEvent.click(screen.getByText('Save'));
  fireEvent.click(screen.getByText('Comment'));
  expect(mockNavigate).not.toHaveBeenCalled();
});

test('returns to intervention list after forced assignment', () => {
  render(<TicketDetailPage />);
  fireEvent.click(screen.getByText('Assign'));
  expect(mockNavigate).toHaveBeenCalledWith('/ticket/intervene');
});
