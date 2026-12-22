import {portable,readPackage} from './WorkflowTransfer';
import {createEmptyWorkflowFullDefinition} from '../../../types/workflow';
jest.mock('../../../services/api',()=>({}));
test('已发布定义离线往返保留连线和映射，清除源环境凭据与授权',()=>{
  const d:any=createEmptyWorkflowFullDefinition();
  d.basicInfo={name:'资源',version:'v2',tenantId:'source',id:'workflow'};
  d.advancedSchema.permissionInfo.adminIdList=['old-user'];
  d.advancedSchema.customizationInfo.hookInfoList=[{url:'https://source',token:'private'}];
  d.processSchema.nodeInfoList=['start','normal','end'].map((type,i)=>({id:String(i),name:type,type,layout:{},props:{
    hookToken:'private',assigneeType:'users',assignee:'old-user',childTasks:[{workflowId:'child',recipientIds:['old-user'],fieldMappings:[{key:'title'}]}]}}));
  d.processSchema.edgeInfoList=[{sourceNodeId:'0',targetNodeId:'1'},{sourceNodeId:'1',targetNodeId:'2'}];
  const raw=JSON.stringify({format:'aioflow.workflow.v1',definition:portable(d)});
  expect(raw).not.toMatch(/private|old-user|https:/);
  const result=readPackage(raw);
  expect(result.processSchema.edgeInfoList).toEqual(d.processSchema.edgeInfoList);
  expect(result.processSchema.nodeInfoList[1].props.childTasks[0]).toEqual({workflowId:'',recipientIds:[],fieldMappings:[{key:'title'}]});
  expect(d.advancedSchema.permissionInfo.adminIdList).toEqual(['old-user']);
  d.processSchema.edgeInfoList[0].sourceNodeId='invalid';
  expect(()=>portable(d)).toThrow();
  expect(()=>readPackage('{}')).toThrow();
});
