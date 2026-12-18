import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import ChildTicketConfig from './ChildTicketConfig';
import { getWorkflowList, getWorkflowVersionList, getWorkflowDetail } from '../../../services/workflow';
import apiClient from '../../../services/api';
jest.mock('../../../services/api', () => ({ __esModule: true, default: { post: jest.fn() } }));
jest.mock('../../commonComponents/RemoteUserPicker', () => ({ __esModule: true, default: () => <div>草稿接收人选择</div> }));
jest.mock('./BranchOrganizationPicker', () => ({ __esModule: true, default: () => <div>工单角色选择</div> }));
jest.mock('./ConditionExpressionEditor', () => ({ __esModule: true, default: () => <div>条件配置</div>, ConditionValueInput: () => <div>固定值输入</div> }));
jest.mock('../../../services/workflow', () => ({ getWorkflowList: jest.fn(), getWorkflowVersionList: jest.fn(), getWorkflowDetail: jest.fn() }));
beforeEach(() => {
  (apiClient.post as jest.Mock).mockResolvedValue({ data: { code: 0, data: { mappings: [{ fieldKey: 'child_name', value: '应用A' }] } } });
  (getWorkflowList as jest.Mock).mockResolvedValue({ code: 0, data: { workflowInfoList: [{ workflowId: 'child', name: '虚机申请' }] } });
  (getWorkflowVersionList as jest.Mock).mockResolvedValue({ code: 0, data: { versionInfoList: [{ id: 'v1', name: 'v1', type: 'default' }] } });
  (getWorkflowDetail as jest.Mock).mockResolvedValue({ code: 0, data: { workflowFullDefination: { formSchema: { componentInfoList: [{ type: 'text', componentKey: 'child_name', componentName: '资源名称', props: {} }] } } } });
});
const schema: any = { componentInfoList: [{ type: 'text', componentKey: 'application', componentName: '应用名称', props: {} }] };
function Editor() {
  const [props, setProps] = useState<any>({ childTasks: [] });
  return <><ChildTicketConfig properties={props} schema={schema} onChange={partial => setProps((previous: any) => ({ ...previous, ...partial }))} /><output data-testid="config">{JSON.stringify(props)}</output></>;
}

test('workflow version and field mappings can be configured without expressions', async () => {
  render(<Editor />); fireEvent.click(screen.getByText('配置子工单')); fireEvent.click(screen.getByText('添加子工单任务'));
  expect(screen.getByTestId('config')).toHaveTextContent('"creationMode":"draft"');
  expect(screen.getByText('草稿接收人选择')).toBeInTheDocument();
  fireEvent.mouseDown(screen.getByLabelText('草稿接收对象'));
  fireEvent.click(screen.getByRole('option', { name: '指定工单角色（任一成员提交）' }));
  expect(screen.getByText('工单角色选择')).toBeInTheDocument();
  fireEvent.mouseDown(screen.getByLabelText('子工作流')); fireEvent.click(await screen.findByRole('option', { name: '虚机申请' }));
  fireEvent.mouseDown(screen.getByLabelText('子流程版本')); fireEvent.click(await screen.findByRole('option', { name: 'v1' }));
  fireEvent.click(screen.getByText('添加字段映射'));
  fireEvent.mouseDown(screen.getByLabelText('子工单字段')); fireEvent.click(await screen.findByRole('option', { name: '资源名称' }));
  fireEvent.mouseDown(screen.getByLabelText('父工单字段')); fireEvent.click(screen.getByRole('option', { name: '应用名称' }));
  expect(screen.getByTestId('config')).toHaveTextContent('"targetKey":"child_name"');
  expect(screen.getByTestId('config')).toHaveTextContent('"sourceKey":"application"');
  expect(screen.getByTestId('config')).toHaveTextContent('"versionName":"v1"');
  fireEvent.click(screen.getByText('模拟映射预览')); fireEvent.click(screen.getByText('预览结果'));
  expect(await screen.findByText('应用A')).toBeInTheDocument();
  expect(apiClient.post).toHaveBeenCalledWith('/api/v1.0/workflows/child_mapping_preview', expect.objectContaining({ task: expect.any(Object) }));
});

test('hook mode exposes the task key and requires a current batch identifier', () => {
  render(<Editor />); fireEvent.click(screen.getByText('配置子工单')); fireEvent.mouseDown(screen.getByLabelText('子工单生成方式'));
  fireEvent.click(screen.getByRole('option', { name: '已有钩子创建并关联' })); fireEvent.click(screen.getByText('添加子工单任务'));
  expect(screen.getByText(/child_batch_id/)).toBeInTheDocument();
  expect(screen.getByTestId('config')).toHaveTextContent('"childGeneration":"hook"');
  expect(screen.queryByText('添加字段映射')).not.toBeInTheDocument();
});
