import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import TimingReport,{timingRanges} from './TimingReport';
import apiClient from '../../services/api';
import {downloadFile} from '../../utils/downloadFile';
jest.mock('../../services/api',()=>({__esModule:true,default:{get:jest.fn()}}));
jest.mock('../../utils/downloadFile',()=>({downloadFile:jest.fn()}));
test('北京时间跨年与闰月',()=>{
  const r=timingRanges(new Date('2023-12-31T16:01:00Z'));
  expect(r.上周).toEqual({start:'2023-12-25',end:'2023-12-31'});
  expect(r['近 7 天']).toEqual({start:'2023-12-26',end:'2024-01-01'});
  expect(timingRanges(new Date('2024-03-10')).上月.end).toBe('2024-02-29');
});
test('快捷日期自动查询并按相同范围导出',async()=>{
  (apiClient.get as jest.Mock).mockImplementation(async(_, {params})=>({data:params.format?new Blob(['test'],{type:'text/csv'}):{code:0,data:{...params,canExport:true,items:[],total:1}}}));
  render(<TimingReport/>);
  fireEvent.click(screen.getByText('上月'));
  const range=timingRanges().上月;
  await waitFor(()=>expect(apiClient.get).toHaveBeenCalledWith('/api/v1.0/manage/timing/report',{params:{...range,page:1}}));
  fireEvent.click(await screen.findByText('导出 CSV'));
  await waitFor(()=>expect(downloadFile).toHaveBeenCalledWith(expect.any(Blob),`计时日报_${range.start}_${range.end}.csv`));
});
