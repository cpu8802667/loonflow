import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useState } from 'react';
import { Edge, Node } from '@xyflow/react';
import ConditionExpressionEditor from './ConditionExpressionEditor';
import GatewayBranches from './GatewayBranches';
import { ConditionGroup } from './branchConditionModel';
import apiClient from '../../../services/api';

jest.mock('../../../services/api', () => ({ __esModule: true, default: { post: jest.fn() } }));
jest.mock('../../commonComponents/RemoteUserPicker', () => () => <div>申请人选择器</div>);
jest.mock('./BranchOrganizationPicker', () => () => <div>组织选择器</div>);
const schema: any = { componentInfoList: [{ type: 'row', children: [{ componentKey: 'quantity', componentName: '申请数量', type: 'number', props: {} }, { componentKey: 'date', componentName: '申请日期', type: 'date', props: {} }] }] };

function Editor() {
  const [groups, setGroups] = useState<ConditionGroup[]>([]);
  return <><ConditionExpressionEditor value={groups} onChange={setGroups} formSchema={schema} /><output data-testid="rules">{JSON.stringify(groups)}</output></>;
}

test('non-developers choose a field, operator and value; editing survives parent rerenders', () => {
  render(<Editor />);
  fireEvent.click(screen.getByText('添加条件组'));
  fireEvent.mouseDown(screen.getByLabelText('判断对象'));
  fireEvent.click(screen.getByRole('option', { name: '申请数量' }));
  fireEvent.mouseDown(screen.getByLabelText('判断方式'));
  fireEvent.click(screen.getByRole('option', { name: '大于' }));
  fireEvent.change(screen.getByLabelText('比较值'), { target: { value: '5' } });
  expect(screen.getByTestId('rules')).toHaveTextContent('"fieldType":"number"');
  expect(screen.getByTestId('rules')).toHaveTextContent('"operator":">"');
  expect(screen.getByTestId('rules')).toHaveTextContent('"value":"5"');
});

test('date intervals use two date pickers with explicit boundaries', () => {
  render(<Editor />); fireEvent.click(screen.getByText('添加条件组'));
  fireEvent.mouseDown(screen.getByLabelText('判断对象')); fireEvent.click(screen.getByRole('option', { name: '申请日期' }));
  fireEvent.mouseDown(screen.getByLabelText('判断方式')); fireEvent.click(screen.getByRole('option', { name: '介于（含起点，不含终点）' }));
  const start = screen.getByLabelText('起点（包含）'); expect(start).toHaveAttribute('type', 'date');
  fireEvent.change(start, { target: { value: '2026-12-01' } });
  fireEvent.change(screen.getByLabelText('终点（不包含）'), { target: { value: '2026-12-10' } });
  expect(screen.getByTestId('rules')).toHaveTextContent('["2026-12-01","2026-12-10"]');
});

function Gateway() {
  const [edges, setEdges] = useState<Edge[]>([
    { id: 'a', source: 'g', target: 'n', data: { properties: { name: 'AA', priority: 0, conditionGroups: [{ id: 'group', conditions: [{ id: 'rule', fieldName: 'quantity', fieldType: 'number', operator: '>', value: 5 }] }] } } },
    { id: 'b', source: 'g', target: 'n', data: { properties: { name: '其他', priority: 1, isDefault: true } } },
  ]);
  return <><GatewayBranches nodeId="g" edges={edges} nodes={[{ id: 'n', data: { properties: { name: '审批' } }, position: { x: 0, y: 0 } }] as Node[]} formSchema={schema}
    onUpdate={(id, props) => setEdges(previous => previous.map(edge => edge.id === id ? { ...edge, data: { properties: props } } : edge))} /><output data-testid="edges">{JSON.stringify(edges)}</output></>;
}

test('default branch can be changed without leaving two defaults and order is persisted', () => {
  render(<Gateway />);
  fireEvent.click(screen.getByText('AA → 审批'));
  fireEvent.click(screen.getAllByLabelText('设为默认分支（其他情况）')[0]);
  const result = JSON.parse(screen.getByTestId('edges').textContent!);
  expect(result.filter((edge: any) => edge.data.properties.isDefault)).toHaveLength(1);
  expect(result[0].data.properties.isDefault).toBe(true);
  fireEvent.click(screen.getAllByLabelText('分支下移')[0]);
  expect(JSON.parse(screen.getByTestId('edges').textContent!)[0].data.properties.priority).toBe(1);
});

test('simulation uses backend rules and renders the selected branch and condition results', async () => {
  (apiClient.post as jest.Mock).mockResolvedValue({ data: { code: 0, data: { selected: 'b', branches: [{ id: 'a', matched: false, groups: [{ conditions: [false] }] }, { id: 'b', isDefault: true, groups: [] }] } } });
  render(<Gateway />); fireEvent.click(screen.getByText('测试分支条件'));
  fireEvent.click(screen.getByText('开始测试'));
  expect(await screen.findByText('目标节点：审批')).toBeInTheDocument();
  expect(screen.getByText('命中第 2 条分支：其他（默认分支）')).toBeInTheDocument();
  expect(apiClient.post).toHaveBeenCalledWith('/api/v1.0/workflows/branch_preview', expect.objectContaining({ branches: expect.any(Array) }));
  expect(screen.getByText('✗ 不满足：申请数量 大于 5')).toBeInTheDocument();
});
