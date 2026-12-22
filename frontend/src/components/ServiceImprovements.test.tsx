import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ServiceImprovements from './ServiceImprovements';
import apiClient from '../services/api';
jest.mock('../services/api',()=>({__esModule:true,default:{get:jest.fn(),post:jest.fn()}}));
test('checks a later period using the frozen baseline and current revision',async()=>{
  const row={id:'plan',name:'缩短验证等待',problem:'等待过长',target:'P90降低20%',ownerId:'user',deadline:'2026-12-30',state:'do',revision:2,config:{start:'2026-12-01',end:'2026-12-07'},baseline:{summary:{count:10,p90:3600}},checkResult:{},events:[]};
  (apiClient.get as jest.Mock).mockResolvedValue({data:{code:0,data:{items:[row]}}});
  (apiClient.post as jest.Mock).mockResolvedValue({data:{code:0,data:{...row,state:'check',revision:3}}});
  render(<MemoryRouter><ServiceImprovements /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button',{name:'查看事项'}));
  fireEvent.click(screen.getByRole('button',{name:'检查效果'}));
  fireEvent.change(screen.getByLabelText('措施或结论说明'),{target:{value:'检查验证通知调整效果'}});
  fireEvent.change(screen.getByLabelText('检查开始日期'),{target:{value:'2026-12-08'}});
  fireEvent.change(screen.getByLabelText('检查结束日期'),{target:{value:'2026-12-14'}});
  fireEvent.click(screen.getByRole('button',{name:'保存记录'}));
  await waitFor(()=>expect(apiClient.post).toHaveBeenCalledWith('/api/v1.0/tickets/analysis/improvements',expect.objectContaining({id:'plan',revision:2,operation:'check',start:'2026-12-08',end:'2026-12-14'})));
  expect(await screen.findByRole('button',{name:'改进固化'})).toBeInTheDocument();
});

test.each([['do','记录措施',3],['check','检查效果',2],['act','改进固化',1]] as const)('指南 %s 只展示可办理事项并打开对应操作',async(action,label,count)=>{
  const items=['plan','do','check','act'].map(state=>({id:state,name:'事项'+state,state,config:{},baseline:{summary:{}},checkResult:{result:{summary:{}}},events:[]}));
  (apiClient.get as jest.Mock).mockResolvedValue({data:{code:0,data:{items}}});
  render(<MemoryRouter initialEntries={['/service/improvements?action='+action]}><ServiceImprovements/></MemoryRouter>);
  const buttons=await screen.findAllByRole('button',{name:label});
  expect(buttons).toHaveLength(count);
  expect(screen.queryByText('事项act')).toBeNull();
  fireEvent.click(buttons[0]);
  expect(await screen.findByRole('dialog')).toHaveTextContent('事项');
});
