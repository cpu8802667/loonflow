import '@testing-library/jest-dom';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {ImportWorkflow} from './WorkflowTransfer';
import {createEmptyWorkflowFullDefinition} from '../../../types/workflow';
import {getSimpleRoles} from '../../../services/role';
import apiClient from '../../../services/api';

jest.mock('../../../hooks/useSnackbar',()=>()=>({showMessage:jest.fn()}));
jest.mock('../../../services/api',()=>({__esModule:true,default:{put:jest.fn()}}));
jest.mock('../../../services/role',()=>({getSimpleRoles:jest.fn()}));

test('导入只使用目标角色，修改选择后需重新确认',async()=>{
  (getSimpleRoles as jest.Mock).mockResolvedValue({code:0,data:{roleInfoList:[{id:'r',name:'生产主管'},{id:'r2',name:'服务主管'}]}});
  (apiClient.put as jest.Mock).mockResolvedValue({data:{code:0,data:{draft:{id:'test'}}}});
  const d:any=createEmptyWorkflowFullDefinition();
  d.basicInfo={name:'申请',version:'v1'};
  d.advancedSchema.permissionInfo.adminIdList=['source-user'];
  d.advancedSchema.permissionInfo.adminRoleIdList=['source-role'];
  d.processSchema.nodeInfoList=['start','end'].map(type=>({id:type,name:type,type,props:{},layout:{}}));
  d.processSchema.edgeInfoList=[{sourceNodeId:'start',targetNodeId:'end'}];
  const {container}=render(<MemoryRouter><ImportWorkflow/></MemoryRouter>);
  fireEvent.change(container.querySelector('input[type=file]')!,{target:{files:[{size:10,text:async()=>JSON.stringify({format:'aioflow.workflow.v1',definition:d})}]}});
  const submit=await screen.findByRole('button',{name:'导入为草稿'});
  expect(submit).toBeDisabled();
  const input=screen.getByRole('combobox',{name:/管理员角色/});
  for(const name of ['生产主管','服务主管']){
    fireEvent.mouseDown(input);
    fireEvent.click(await screen.findByRole('option',{name}));
    fireEvent.blur(input);
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(submit).toBeEnabled();
  }
  fireEvent.click(submit);
  await waitFor(()=>expect(apiClient.put).toHaveBeenCalled());
  const value=JSON.parse((apiClient.put as jest.Mock).mock.calls[0][1].contentJson);
  expect(value.advancedSchema.permissionInfo).toMatchObject({adminIdList:[],adminRoleIdList:['r','r2']});
  expect(value.importedWorkflow).toBe(true);
});
