import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { WorkflowList } from './index';
import { getWorkflowList } from '../../../services/workflow';

jest.mock('../../../services/workflow', () => ({ getWorkflowList: jest.fn() }));
jest.mock('../../../hooks/useSnackbar', () => { const showMessage = jest.fn(); return { __esModule: true, default: () => ({ showMessage }) }; });
jest.mock('react-i18next', () => { const t = (key: string) => key; return { useTranslation: () => ({ t }) }; });
jest.mock('./workflowVersion', () => () => null);
const load = getWorkflowList as jest.Mock;
const rows = [
  { id: 'draft-id', name: 'Draft workflow', workflowId: '00000000-0000-0000-0000-000000000000', status: 'draft', description: 'Unpublished', version: '', createdAt: '2026-12-08T00:00:00Z', updatedAt: '2026-12-08T01:00:00Z' },
  { id: 'published-id', name: 'Published workflow', workflowId: 'workflow-id', status: 'published', description: 'Live', version: 'V1', createdAt: '2026-12-07T00:00:00Z', updatedAt: '2026-12-07T00:00:00Z' },
];
beforeEach(() => { load.mockReset(); load.mockResolvedValue({ code: 0, data: { workflowInfoList: rows, total: 2 } }); });

test('published and draft rows are clearly distinguished and drafts resume directly', async () => {
  render(<MemoryRouter><WorkflowList /></MemoryRouter>);
  const draft = await screen.findByRole('row', { name: /Draft workflow/ });
  const published = screen.getByRole('row', { name: /Published workflow/ });
  expect(within(draft).getByText('workflow.catalog.draft')).toBeInTheDocument();
  expect(within(published).getByText('workflow.catalog.published')).toBeInTheDocument();
  expect(within(draft).getByRole('link', { name: 'workflow.draft.continue' })).toHaveAttribute('href', expect.stringContaining('draft_id=draft-id'));
  expect(within(published).getByRole('button', { name: 'common.edit' })).toBeInTheDocument();
  expect(load).toHaveBeenCalledWith('', 1, 10, 'all');
});

test('changing the status filter requests the correct server-side catalog', async () => {
  render(<MemoryRouter><WorkflowList /></MemoryRouter>);
  await screen.findByText('Draft workflow');
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'workflow.catalog.status' }));
  fireEvent.click(screen.getByRole('option', { name: 'workflow.catalog.draft' }));
  await waitFor(() => expect(load).toHaveBeenLastCalledWith('', 1, 10, 'draft'));
  await screen.findByText('Draft workflow');
});
