import '@testing-library/jest-dom';
import {render, screen} from '@testing-library/react';
import {TimelineSummary, StageFlag} from './TimelineSummary';

test('整单和阶段分别计算超时，最大阶段偏差优先显示',()=>{
  const metrics = [
    {scope:'overall',category:'',name:'整体办结',state:'overdue',targetSeconds:28800,consumedSeconds:30240},
    {scope:'stage',category:'implementation',name:'实施',state:'overdue',targetSeconds:10800,consumedSeconds:12960},
    {scope:'stage',category:'verification',name:'验证',state:'overdue',targetSeconds:7200,consumedSeconds:10800}
  ];
  render(<><TimelineSummary metrics={metrics}/><StageFlag metrics={metrics} category="verification"/></>);
  expect(screen.getByRole('alert')).toHaveTextContent(/整单超时 24分钟.*验证 超时 1小时.*实施 超时 36分钟/);
  expect(screen.getByText('阶段超时 1小时')).toBeInTheDocument();
});
