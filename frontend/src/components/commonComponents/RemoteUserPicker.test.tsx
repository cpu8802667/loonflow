import { act, fireEvent, render, screen } from '@testing-library/react';
import RemoteUserPicker from './RemoteUserPicker';
import { getUserOptions } from '../../services/user';
jest.mock('../../services/user', () => ({ getUserOptions: jest.fn() }));
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());
const result = (id: string, hasMore = false) => ({ code: 0, data: { userInfoList: [{ id, name: id, alias: '' }], hasMore } });

test('debounces typing and cancels the previous request', async () => {
  let firstResolve: (value: any) => void = () => {};
  (getUserOptions as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { firstResolve = resolve; }))
    .mockResolvedValue(result('new-result'));
  render(<RemoteUserPicker label="人员" ids={[]} onChange={() => {}} />);
  const input = screen.getByRole('combobox');
  fireEvent.mouseDown(input);
  await act(async () => { jest.advanceTimersByTime(350); });
  const oldSignal = (getUserOptions as jest.Mock).mock.calls[0][3];
  fireEvent.change(input, { target: { value: 'a' } });
  fireEvent.change(input, { target: { value: 'admin' } });
  expect(oldSignal.aborted).toBe(true);
  await act(async () => { jest.advanceTimersByTime(349); });
  expect(getUserOptions).toHaveBeenCalledTimes(1);
  await act(async () => { jest.advanceTimersByTime(1); });
  expect(getUserOptions).toHaveBeenLastCalledWith('admin', 1, '', expect.any(AbortSignal));
  await act(async () => firstResolve(result('old-result')));
  expect(screen.queryByRole('option', { name: 'old-result' })).toBeNull();
  expect(screen.getByRole('option', { name: 'new-result' })).toBeTruthy();
});

test('loads next page on scroll without dropping previous results', async () => {
  (getUserOptions as jest.Mock).mockResolvedValueOnce(result('page-one', true)).mockResolvedValueOnce(result('page-two'));
  render(<RemoteUserPicker label="人员" ids={[]} onChange={() => {}} />);
  fireEvent.mouseDown(screen.getByRole('combobox'));
  await act(async () => { jest.advanceTimersByTime(350); });
  const list = screen.getByRole('listbox');
  Object.defineProperties(list, { scrollTop: { value: 100, writable: true }, clientHeight: { value: 100 }, scrollHeight: { value: 200 } });
  fireEvent.scroll(list);
  await act(async () => { jest.advanceTimersByTime(350); });
  expect(getUserOptions).toHaveBeenLastCalledWith('', 2, '', expect.any(AbortSignal));
  expect(screen.getByRole('option', { name: 'page-one' })).toBeTruthy();
  expect(screen.getByRole('option', { name: 'page-two' })).toBeTruthy();
});
