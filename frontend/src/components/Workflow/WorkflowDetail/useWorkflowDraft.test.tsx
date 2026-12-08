import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import useWorkflowDraft, { readBackups } from './useWorkflowDraft';
import { createEmptyWorkflowFullDefinition } from '../../../types/workflow';
import { archiveWorkflowDraft, getWorkflowDraft, listWorkflowDrafts, putWorkflowDraft } from '../../../services/workflowDraft';

jest.mock('../../../utils/cookie', () => ({ getCookie: () => undefined }));
jest.mock('../../../services/api', () => ({ __esModule: true, default: {} }));
jest.mock('../../../services/workflowDraft', () => ({
  ...jest.requireActual('../../../services/workflowDraft'),
  archiveWorkflowDraft: jest.fn(), getWorkflowDraft: jest.fn(), listWorkflowDrafts: jest.fn(), putWorkflowDraft: jest.fn(),
}));
const list = listWorkflowDrafts as jest.Mock, put = putWorkflowDraft as jest.Mock, get = getWorkflowDraft as jest.Mock;
const source = '00000000-0000-0000-0000-000000000000';
function Harness({ requestedId = null }: { requestedId?: string | null }) {
  const [data, setData] = useState(createEmptyWorkflowFullDefinition);
  const draft = useWorkflowDraft(data, setData, true, source, '', requestedId);
  return <>
    <div data-testid="status">{draft.status}</div><div data-testid="name">{data.basicInfo.name}</div>
    <button onClick={() => setData(prev => ({ ...prev, basicInfo: { ...prev.basicInfo, name: prev.basicInfo.name + 'x' } }))}>Edit</button>
    <button onClick={() => void draft.save()}>Save</button><button onClick={() => void draft.save(true)}>Copy</button>
    <button onClick={() => draft.recover(draft.recovery)}>Recover</button>
    <button onClick={() => void draft.archive()}>Archive</button>
  </>;
}
beforeEach(() => {
  jest.useFakeTimers(); localStorage.clear(); jest.clearAllMocks();
  list.mockResolvedValue({ drafts: [], total: 0 });
  put.mockImplementation(async (id, revision, contentJson) => ({ id, revision: revision + 1, contentJson, updatedAt: new Date().toISOString() }));
});
afterEach(() => { jest.useRealTimers(); });
const ready = async () => { await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('idle')); };

test('edits back up immediately and sync after five seconds', async () => {
  render(<Harness />); await ready();
  fireEvent.click(screen.getByText('Edit'));
  expect(readBackups(`workflow-draft-v2:anonymous:${source}:`)[0].contentJson).toContain('"name":"x"');
  expect(put).not.toHaveBeenCalled();
  await act(async () => { jest.advanceTimersByTime(5000); });
  expect(put).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('status')).toHaveTextContent('saved');
});

test('network failure retains local content and retries successfully', async () => {
  put.mockRejectedValueOnce(new Error('offline'));
  render(<Harness />); await ready(); fireEvent.click(screen.getByText('Edit'));
  await act(async () => { jest.advanceTimersByTime(5000); });
  expect(screen.getByTestId('status')).toHaveTextContent('offline');
  expect(readBackups(`workflow-draft-v2:anonymous:${source}:`)).toHaveLength(1);
  await act(async () => { jest.advanceTimersByTime(5000); });
  expect(screen.getByTestId('status')).toHaveTextContent('saved');
});

test('conflicts stop overwrites and allow a separate copy', async () => {
  put.mockRejectedValueOnce({ response: { status: 409 } });
  render(<Harness />); await ready(); fireEvent.click(screen.getByText('Edit'));
  await act(async () => { jest.advanceTimersByTime(5000); });
  expect(screen.getByTestId('status')).toHaveTextContent('conflict');
  const originalId = put.mock.calls[0][0];
  await act(async () => { jest.advanceTimersByTime(30000); });
  expect(put).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Copy'));
  await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('saved'));
  expect(put.mock.calls[1][0]).not.toBe(originalId);
  expect(screen.getByTestId('status')).toHaveTextContent('saved');
});

test('edits made during an in-flight save are subsequently saved', async () => {
  let resolve: (value: any) => void = () => {};
  put.mockImplementationOnce((id, revision, contentJson) => new Promise(done => { resolve = () => done({ id, revision: 1, contentJson, updatedAt: new Date().toISOString() }); }));
  render(<Harness />); await ready(); fireEvent.click(screen.getByText('Edit'));
  await act(async () => { jest.advanceTimersByTime(5000); });
  fireEvent.click(screen.getByText('Edit'));
  await act(async () => { resolve({}); });
  await act(async () => { jest.advanceTimersByTime(5000); });
  expect(put.mock.calls[1][2]).toContain('"name":"xx"');
});

test('database draft recovery is explicit and archival does not delete snapshots', async () => {
  const content = createEmptyWorkflowFullDefinition(); content.basicInfo.name = 'Restored';
  list.mockResolvedValue({ drafts: [{ id: 'draft' }], total: 1 });
  get.mockResolvedValue({ id: 'draft', revision: 3, updatedAt: new Date().toISOString(), contentJson: JSON.stringify(content) });
  (archiveWorkflowDraft as jest.Mock).mockResolvedValue({});
  render(<Harness />);
  await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('recovery'));
  expect(screen.getByTestId('name')).toHaveTextContent('');
  fireEvent.click(screen.getByText('Recover'));
  expect(screen.getByTestId('name')).toHaveTextContent('Restored');
  fireEvent.click(screen.getByText('Archive'));
  await waitFor(() => expect(archiveWorkflowDraft).toHaveBeenCalled());
  expect(archiveWorkflowDraft).toHaveBeenCalledWith('draft', 3);
});


test('explicit draft links still recover a newer unsynced browser copy', async () => {
  const remote = createEmptyWorkflowFullDefinition(); remote.basicInfo.name = 'Remote';
  const local = { ...remote, basicInfo: { ...remote.basicInfo, name: 'Unsynced local' } };
  const prefix = `workflow-draft-v2:anonymous:${source}:`;
  localStorage.setItem(`${prefix}:snapshot:linked:old-session`, JSON.stringify({ id: 'linked', revision: 2,
    contentJson: JSON.stringify(local), ackContent: JSON.stringify(remote), timestamp: Date.now() + 1000 }));
  get.mockResolvedValue({ id: 'linked', revision: 2, updatedAt: new Date().toISOString(), contentJson: JSON.stringify(remote) });
  render(<Harness requestedId="linked" />);
  await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('recovery'));
  fireEvent.click(screen.getByText('Recover'));
  expect(screen.getByTestId('name')).toHaveTextContent('Unsynced local');
  await act(async () => { jest.advanceTimersByTime(5000); });
  expect(put.mock.calls[0][2]).toContain('Unsynced local');
});

test('strict-mode effect replay does not create duplicate drafts', async () => {
  render(<React.StrictMode><Harness /></React.StrictMode>);
  await ready();
  fireEvent.click(screen.getByText('Edit'));
  await act(async () => { jest.advanceTimersByTime(5000); });
  expect(put).toHaveBeenCalledTimes(1);
});
