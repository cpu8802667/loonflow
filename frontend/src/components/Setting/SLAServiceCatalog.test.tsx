import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SLAServiceCatalog from './SLAServiceCatalog';
import apiClient from '../../services/api';
import { getSimpleWorkflowList, getTicketCreationForm } from '../../services/workflow';
jest.mock('../../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('../../services/workflow', () => ({ getSimpleWorkflowList: jest.fn(), getTicketCreationForm: jest.fn() }));
jest.mock('../commonComponents/RemoteUserPicker', () => () => null);
jest.mock('../Workflow/WorkflowProcess/ConditionExpressionEditor', () => () => null);

test('publishes service hours as seconds and uses workflow ID rather than basic-info ID', async () => {
  (apiClient.get as jest.Mock).mockImplementation((url: string) => Promise.resolve({ data: { code: 0, data: url.endsWith('/sla/services')
    ? { items: [] } : { rules: [{ kind: 'policy', code: '24x7', name: '7×24', revision: 1, enabled: true }] } } }));
  (getSimpleWorkflowList as jest.Mock).mockResolvedValue({ code: 0, data: { workflowInfoList: [{ id: 'basic', workflowId: 'flow', name: '虚机申请' }] } });
  (getTicketCreationForm as jest.Mock).mockResolvedValue({ code: 0, data: { formSchema: { componentInfoList: [] } } });
  (apiClient.post as jest.Mock).mockResolvedValue({ data: { code: 0 } });
  render(<SLAServiceCatalog />);
  fireEvent.click(screen.getByRole('button', { name: '新增服务目录' }));
  fireEvent.change(screen.getByLabelText('服务名称'), { target: { value: '标准虚机' } });
  fireEvent.change(screen.getByLabelText('服务编码'), { target: { value: 'VM' } });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '关联工作流' }));
  fireEvent.click(await screen.findByRole('option', { name: '虚机申请' }));
  fireEvent.click(screen.getByRole('button', { name: '发布目录版本' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/api/v1.0/manage/sla/services', expect.objectContaining({
    workflowId: 'flow', name: '标准虚机', policyCode: '24x7', conditions: [],
    targets: [expect.objectContaining({ scope: 'overall', seconds: 57600 })]
  })));
});
