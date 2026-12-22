import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ServiceAnalysis from './ServiceAnalysis';
import apiClient from '../services/api';
jest.mock('../services/api',()=>({__esModule:true,default:{get:jest.fn(),post:jest.fn()}}));
jest.mock('./Ticket/TicketList/FieldSearch',()=>()=>null);
jest.mock('./commonComponents/RemoteUserPicker',()=>()=>null);
const summary={count:2,samples:2,timedSamples:2,evaluated:2,met:1,overdue:1,rate:50,mean:3600,median:3600,p90:4000,backlog:0,reworkRate:0,incomplete:0};
test('从改进事项按原口径复查，保留基线、检查期与服务范围',async()=>{
  const config={service:'VM',start:'2026-12-01',end:'2026-12-07',mode:'finished',basis:'closed',metric:'rate',dimension:'service',chart:'bar',comparison:'none'};
  const checked={...config,start:'2026-12-08',end:'2026-12-14'};
  const item={id:'p',state:'act',name:'缩短交付',config,baseline:{summary},events:[],checkResult:{result:{config:checked,summary:{...summary,rate:75}}}};
  (apiClient.get as jest.Mock).mockImplementation((url:string)=>Promise.resolve({data:{code:0,data:{canImprove:true,teams:[],roles:[],departments:[],categories:[],versions:[],services:[{code:'VM',name:'虚机'}],items:url.endsWith('improvements')?[item]:[]}}}));
  render(<MemoryRouter><ServiceAnalysis /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('tab',{name:'持续改进'}));
  fireEvent.click(await screen.findByRole('button',{name:'查看事项'}));
  expect(screen.getByText('+25.00 个百分点')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'按原口径重新分析'}));
  await screen.findByRole('button',{name:'保存报表'});
  expect(apiClient.post).toHaveBeenCalledWith('/api/v1.0/tickets/analysis',{operation:'run',config:{...checked,comparison:'custom',compareStart:config.start,compareEnd:config.end}});
});
beforeEach(()=>{
  jest.clearAllMocks();
  (apiClient.get as jest.Mock).mockImplementation((url:string)=>Promise.resolve({data:{code:0,data:url.endsWith('/reports')?{items:[]}:{services:[{code:'VM',name:'虚机'}],versions:[],teams:[],departments:[],category:'all',canImprove:true}}}));
  (apiClient.post as jest.Mock).mockImplementation((_url:string,payload:any)=>Promise.resolve({data:{code:0,data:payload.operation==='details'?{items:[],total:0,page:1,config:payload.config}:payload.name?{id:'report',name:payload.name,revision:1,config:payload.config}:{config:payload.config,summary,groups:[{key:payload.config.dimension==='stage'?'verification':'VM',label:payload.config.dimension==='stage'?'验证':'虚机',...summary}],warnings:[],observations:[],distribution:[],aging:[]}}}));
});
test('inherits the service and dates when opening verification-overdue details and returns through breadcrumbs',async()=>{
  render(<MemoryRouter><ServiceAnalysis /></MemoryRouter>);
  await waitFor(()=>expect(screen.getByRole('button',{name:'开始分析'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button',{name:'开始分析'}));
  fireEvent.click((await screen.findAllByRole('button',{name:'虚机'}))[0]);
  await screen.findAllByRole('button',{name:'验证'});
  const runCalls=(apiClient.post as jest.Mock).mock.calls;
  const staged=runCalls[runCalls.length-1][1].config;
  expect(staged.service).toBe('VM');
  fireEvent.click(screen.getByRole('button',{name:'验证超时 1'}));
  await waitFor(()=>expect(apiClient.post).toHaveBeenLastCalledWith('/api/v1.0/tickets/analysis',expect.objectContaining({operation:'details',config:expect.objectContaining({service:'VM',stage:'verification',status:'overdue',start:staged.start,end:staged.end})})));
  fireEvent.click(screen.getByRole('button',{name:'服务总体'}));
  await waitFor(()=>expect(apiClient.post).toHaveBeenLastCalledWith('/api/v1.0/tickets/analysis',expect.objectContaining({operation:'run',config:expect.objectContaining({dimension:'service',service:''})})));
});
test('saves visual report configuration rather than SQL',async()=>{
  render(<MemoryRouter><ServiceAnalysis /></MemoryRouter>);
  await waitFor(()=>expect(screen.getByRole('button',{name:'开始分析'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button',{name:'开始分析'}));
  fireEvent.click(await screen.findByRole('button',{name:'保存报表'}));
  fireEvent.change(screen.getByLabelText('报表名称'),{target:{value:'验证耗时分析'}});
  fireEvent.click(screen.getByRole('button',{name:'保存配置'}));
  await waitFor(()=>expect(apiClient.post).toHaveBeenCalledWith('/api/v1.0/tickets/analysis/reports',expect.objectContaining({name:'验证耗时分析',visibility:'personal',config:expect.objectContaining({dimension:'service'})})));
});


test('empty results explain missing SLA collection and disable empty ticket drilldown',async()=>{
  (apiClient.post as jest.Mock).mockImplementation((_url:string,payload:any)=>Promise.resolve({data:{code:0,data:{config:payload.config,summary:{...summary,count:0,timedSamples:0,evaluated:0,met:0,overdue:0,rate:null},groups:[],warnings:[],observations:[],distribution:[],aging:[],diagnostics:{code:'not_collected',message:'该范围有工单，但尚未采集到对应SLA记录。',counts:{visibleTickets:1,modeTickets:1,withSla:0,withoutSla:1,boundSla:0},scopeWorkflows:1,configuredWorkflows:0,scopeNote:'诊断不限制日期',steps:['请先检查服务标准和SLA后台采集。'],canConfigure:true}}}}));
  render(<MemoryRouter><ServiceAnalysis /></MemoryRouter>);
  await waitFor(()=>expect(screen.getByRole('button',{name:'开始分析'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button',{name:'开始分析'}));
  expect(await screen.findByText('查询已完成，暂无可分析数据')).toBeInTheDocument();
  expect(screen.getByText('该范围有工单，但尚未采集到对应SLA记录。')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'工单明细'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'检查服务标准'})).toBeInTheDocument();
});
