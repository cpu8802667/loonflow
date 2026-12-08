import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import WorkflowVersion from './index';
import { getWorkflowVersionList, updateWorkflowVersion } from '../../../../services/workflow';

jest.mock('../../../../services/workflow', () => ({ getWorkflowVersionList: jest.fn(), updateWorkflowVersion: jest.fn() }));
const mockShowMessage = jest.fn();
jest.mock('../../../../hooks/useSnackbar', () => ({ __esModule: true, default: () => ({ showMessage: mockShowMessage }) }));
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const load = getWorkflowVersionList as jest.Mock;
const save = updateWorkflowVersion as jest.Mock;
const version = { id: 'version', name: 'v1', description: '', type: 'candidate', createdAt: '2026-12-08' };
beforeEach(() => { jest.clearAllMocks(); load.mockResolvedValue({ code: 0, data: { versionInfoList: [version], total: 1 } }); });

test('starts at API page one and refreshes persisted status after editing', async () => {
  save.mockResolvedValue({ code: 0 });
  render(<WorkflowVersion workflowId="workflow" />);
  fireEvent.click(await screen.findByRole('button', { name: 'workflow.editVersion' }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'workflow.versionType' }));
  fireEvent.click(screen.getByRole('option', { name: 'workflow.versionStatus.archived' }));
  load.mockResolvedValue({ code: 0, data: { versionInfoList: [{ ...version, type: 'archived' }], total: 1 } });
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith('workflow', 'version', expect.objectContaining({ type: 'archived' })));
  await waitFor(() => expect(within(screen.getByRole('table')).getByText('workflow.versionStatus.archived')).toBeInTheDocument());
  expect(load).toHaveBeenLastCalledWith('workflow', '', 1, 10);
  expect(screen.getByRole('button', { name: 'workflow.editWorkflow' })).toBeDisabled();
});

test('cancel closes editor without saving', async () => {
  render(<WorkflowVersion workflowId="workflow" />);
  fireEvent.click(await screen.findByRole('button', { name: 'workflow.editVersion' }));
  fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(save).not.toHaveBeenCalled();
});
