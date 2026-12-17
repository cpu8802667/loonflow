import { act, fireEvent, render, screen } from '@testing-library/react';
import SensitiveField from './SensitiveField';
import { revealSensitiveField } from '../../services/ticket';
jest.mock('../../services/ticket', () => ({ revealSensitiveField: jest.fn() }));
const reveal = revealSensitiveField as jest.Mock;
beforeEach(() => reveal.mockReset());

test('never fetches automatically; explicit reveal stays out of submitted value and hides on window blur', async () => {
  const update = jest.fn();
  reveal.mockResolvedValue({ code: 0, data: { value: 'private-value' } });
  render(<SensitiveField value={{ sensitiveSet: true }} onChange={update} readonly ticketId="ticket" fieldKey="secret" />);
  expect(reveal).not.toHaveBeenCalled();
  expect(screen.queryByText('private-value')).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText('private-value')).toBeTruthy();
  expect(reveal).toHaveBeenCalledWith('ticket', 'secret');
  expect(update).not.toHaveBeenCalled();
  act(() => window.dispatchEvent(new Event('blur')));
  expect(screen.queryByText('private-value')).toBeNull();
});

test('denied reveal displays the reason without plaintext', async () => {
  reveal.mockResolvedValue({ code: -1, msg: '没有查看权限' });
  render(<SensitiveField value={{ sensitiveSet: true }} onChange={jest.fn()} readonly ticketId="t" fieldKey="s" />);
  fireEvent.click(screen.getByRole('button'));
  await screen.findByText('没有查看权限');
  expect(screen.queryByText('隐藏内容')).toBeNull();
});

test('automatically hides revealed text after 30 seconds', async () => {
  jest.useFakeTimers();
  reveal.mockResolvedValue({ code: 0, data: { value: 'temporary' } });
  render(<SensitiveField value={{ sensitiveSet: true }} onChange={jest.fn()} readonly ticketId="t" fieldKey="s" />);
  fireEvent.click(screen.getByRole('button'));
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText('temporary')).toBeTruthy();
  act(() => jest.advanceTimersByTime(30000));
  expect(screen.queryByText('temporary')).toBeNull();
  jest.useRealTimers();
});
