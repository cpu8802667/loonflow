import '@testing-library/jest-dom';
import {fireEvent,render,screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {useSelector} from 'react-redux';
import ImprovementGuide from './ImprovementGuide';

jest.mock('react-redux',()=>({useSelector:jest.fn()}));
test('管理员可以沿循环查看步骤和操作入口',()=>{
  (useSelector as unknown as jest.Mock).mockReturnValue({type:'admin'});
  render(<MemoryRouter><ImprovementGuide/></MemoryRouter>);
  expect(screen.getByText('进入服务分析')).toHaveAttribute('href','/service/analysis');
  fireEvent.click(screen.getByText(/下一步 · 执行措施/));
  expect(screen.getByText('记录措施')).toHaveAttribute('href','/service/improvements?action=do');
  for(const [letter,action] of [['D','do'],['C','check'],['A','act']]){
    expect(screen.getByText(letter).closest('a')).toHaveAttribute('href','/service/improvements?action='+action);
  }
  fireEvent.mouseEnter(screen.getByText('C'));
  expect(screen.getByText(/10.25 小时/)).toBeInTheDocument();
  fireEvent.mouseEnter(screen.getByText('A'));
  fireEvent.click(screen.getByText(/返回计划/));
  expect(screen.getByText('P · 制定计划')).toBeInTheDocument();
});
test('仅有分析权限时隐藏管理入口',()=>{
  (useSelector as unknown as jest.Mock).mockReturnValue({permissionsLoaded:true,menuPermissions:['sla_analysis']});
  render(<MemoryRouter><ImprovementGuide/></MemoryRouter>);
  fireEvent.click(screen.getByText('D'));
  expect(screen.getByText('D').closest('a')).toBeNull();
  expect(screen.getByText(/需要「持续改进」权限/)).toBeInTheDocument();
});
