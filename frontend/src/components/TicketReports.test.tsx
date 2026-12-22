import '@testing-library/jest-dom';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import apiClient from '../services/api';
import TicketReports from './TicketReports';
import {downloadFile} from '../utils/downloadFile';
jest.mock('../services/api',()=>({__esModule:true,default:{get:jest.fn(),post:jest.fn()}}));
jest.mock('../utils/downloadFile',()=>({downloadFile:jest.fn()}));
test('按选择的基础和自定义字段下载完整匹配范围',async()=>{
  (apiClient.get as jest.Mock).mockResolvedValue({data:{code:0,data:{versions:[{workflow:'vm',name:'虚拟机申请',version:'v1',id:'v1'}],basic:[{id:'sn',name:'编号'},{id:'title',name:'标题'}]}}});
  (apiClient.post as jest.Mock).mockResolvedValueOnce({data:{code:0,data:{count:32,fields:[]}}})
    .mockResolvedValueOnce({data:{code:0,data:{count:21,fields:[{id:'demo',name:'申请数量',type:'number'}]}}})
    .mockResolvedValueOnce({data:new Blob(['test'],{type:'text/csv'})});
  render(<TicketReports/>);
  await screen.findByText('导出 CSV');
  expect(screen.queryByLabelText('搜索自定义字段')).toBeNull();
  fireEvent.mouseDown(screen.getByPlaceholderText('全部工作流'));
  fireEvent.click(await screen.findByRole('option',{name:'虚拟机申请'}));
  fireEvent.click(await screen.findByLabelText('申请数量 · 数字'));
  fireEvent.click(screen.getByLabelText('标题'));
  fireEvent.click(screen.getByText('导出 CSV'));
  await waitFor(()=>expect(downloadFile).toHaveBeenCalled());
  expect(apiClient.post).toHaveBeenLastCalledWith('/api/v1.0/tickets/export',expect.objectContaining({workflow:'vm',custom:['demo'],basic:['sn']}),{responseType:'blob'});
});
