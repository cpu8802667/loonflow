import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import SLADashboard from './SLADashboard';
import apiClient from '../services/api';
jest.mock('../services/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
const fixture = () => ({ counts: { pending: 2, todayPending: 1, risk: 1, overdue: 1, held: 0, missing: 0, abnormal: 0, completed: 0, evaluated: 0, met: 0, excluded: 0, unassessed: 0, rate: null }, freshness: { oldest: null }, departmentAvailable: false, departments: [], stages: [{ category:'approval', name:'审批', total:2, met:1, overdue:1 }], total:1, items:[{ id:'one', sn:'SR-001', title:'虚机交付', createdAt:null, sla:{ state:'overdue', name:'审批', dueAt:null } }] });
beforeEach(() => { jest.clearAllMocks(); (apiClient.get as jest.Mock).mockResolvedValue({ data:{ code:0, data:fixture() } }); });
test('drills from a risk or stage to tickets and opens ticket details', async () => {
  render(<MemoryRouter><Routes><Route path="/" element={<SLADashboard />} /><Route path="/ticket/one" element={<div>详情页面</div>} /></Routes></MemoryRouter>);
  expect(await screen.findByText('SR-001')).toBeInTheDocument();
  expect(screen.getByText(/整体达标率 暂无数据/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name:/即将超时/ }));
  await waitFor(() => expect(apiClient.get).toHaveBeenLastCalledWith('/api/v1.0/tickets/sla_dashboard', expect.objectContaining({ params:expect.objectContaining({ kind:'risk', page:1 }) })));
  fireEvent.click(screen.getByRole('button', { name:/审批.*超时/ }));
  await waitFor(() => expect(apiClient.get).toHaveBeenLastCalledWith('/api/v1.0/tickets/sla_dashboard', expect.objectContaining({ params:expect.objectContaining({ kind:'stage', category:'approval' }) })));
  fireEvent.click(await screen.findByRole('button', { name:'查看工单' }));
  expect(await screen.findByText('详情页面')).toBeInTheDocument();
});
test('restricts department selector and changes reporting time range', async () => {
  render(<MemoryRouter><SLADashboard /></MemoryRouter>);
  await screen.findByText('SR-001');
  fireEvent.mouseDown(screen.getByRole('combobox', { name:'查看范围' }));
  expect(screen.queryByRole('option', { name:'部门工单' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('option', { name:'我的工单' }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name:'办结范围' }));
  fireEvent.click(screen.getByRole('option', { name:'近7天' }));
  await waitFor(() => expect(apiClient.get).toHaveBeenLastCalledWith('/api/v1.0/tickets/sla_dashboard', expect.objectContaining({ params:expect.objectContaining({ days:7 }) })));
});


test('ordinary users do not see administrative diagnostics cards', async () => {
  render(<MemoryRouter><SLADashboard /></MemoryRouter>);
  await screen.findByText('SR-001');
  expect(screen.queryByRole('button', { name:/未配标准/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name:/数据异常/ })).not.toBeInTheDocument();
});

test('missing standards drilldown shows workflows instead of individual tickets', async () => {
  (apiClient.get as jest.Mock).mockImplementation((_url, config) => Promise.resolve({ data:{ code:0, data:{ ...fixture(), diagnosticsAvailable:true, canConfigureSla:true,
    counts:{ ...fixture().counts, missing:1 }, ...(config.params.kind === 'missing' ? { itemType:'workflow', items:[{ workflowId:'flow', name:'虚机申请', versionId:'v1' }] } : {})
  } } }));
  render(<MemoryRouter><Routes><Route path="/" element={<SLADashboard />} /><Route path="/service/catalog" element={<div>标准配置页</div>} /></Routes></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name:/未配标准/ }));
  expect(await screen.findByText('虚机申请')).toBeInTheDocument();
  expect(screen.queryByText('SR-001')).not.toBeInTheDocument();
  expect(screen.getByText('工作流名称')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name:'配置标准' }));
  expect(await screen.findByText('标准配置页')).toBeInTheDocument();
});
