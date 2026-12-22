import {PermissionPicker} from '../WorkflowAdvanced/PermissionConfig';
import {Checkbox,FormControlLabel} from '@mui/material';
import RemoteUserPicker from '../../commonComponents/RemoteUserPicker';
import BranchOrganizationPicker from '../WorkflowProcess/BranchOrganizationPicker';
import {Autocomplete,TextField} from '@mui/material';
import {useEffect,useState} from 'react';
import {Alert,Button,Dialog,DialogActions,DialogContent,DialogTitle,Stack,Typography} from '@mui/material';
import {useNavigate} from 'react-router-dom';
import {v4 as uuid} from 'uuid';
import {getWorkflowList,getWorkflowDetail} from '../../../services/workflow';
import {parseDraft,putWorkflowDraft} from '../../../services/workflowDraft';
import {createEmptyWorkflowFullDefinition,IWorkflowFullDefinition} from '../../../types/workflow';
import {downloadFile} from '../../../utils/downloadFile';
import useSnackbar from '../../../hooks/useSnackbar';

const fresh='00000000-0000-0000-0000-000000000000';
const format='aioflow.workflow.v1';
const limit=2*1024*1024;
const invalid='文件格式不正确，请使用工作流版本导出的 JSON 文件。';

export function portable(input:IWorkflowFullDefinition){
  const d=parseDraft(JSON.stringify(input,(key,value)=>{
    if(['__proto__','constructor','prototype'].includes(key))throw Error(invalid);
    if(/^(hookUrl|dataSourceUrl|externalUrl|url|token|password|secret|apiKey|authorization|headers|credential)$|(?:Token|Password|Secret|ApiKey|Headers)$/.test(key))return typeof value==='string'?'':undefined;
    return value;
  }));
  const b=d.basicInfo;
  const {nodeInfoList:nodes,edgeInfoList:edges}=d.processSchema;
  const rows=d.formSchema.componentInfoList;
  if(typeof b.name!=='string'||!b.name.trim()||typeof b.version!=='string'||!b.version||
    !nodes.some(n=>n.type==='start')||!nodes.some(n=>n.type==='end')||
    rows.some(r=>r.type!=="row"||!Array.isArray(r.children)||r.children.some(c=>!c.componentKey||!c.type||!c.props)))throw Error(invalid);
  for(const row of rows){
    if(row.type==='row')for(const child of row.children){
      if(['sensitive','user','department','image','file'].includes(child.type)){
        delete child.value;
        delete (child.props as any).value;
        delete (child.props as any).defaultValue;
      }
    }
  }
  const ids=new Set(nodes.map(n=>n.id));
  if(ids.size!==nodes.length||edges.some(e=>!ids.has(e.sourceNodeId)||!ids.has(e.targetNodeId)))throw Error('节点重复或连线缺少端点');
  const starts=nodes.filter(n=>n.type==='start');
  if(starts.length!==1)throw Error('工作流必须有且只有一个开始节点');
  const reachable=new Set([starts[0].id]);
  const links=new Map<string,string[]>();
  for(const edge of edges){
    if(!links.has(edge.sourceNodeId))links.set(edge.sourceNodeId,[]);
    links.get(edge.sourceNodeId)!.push(edge.targetNodeId);
  }
  reachable.forEach(id=>links.get(id)?.forEach(next=>reachable.add(next)));
  if(!nodes.some(n=>n.type==='end'&&reachable.has(n.id)))throw Error('开始节点无法流转到结束节点，请检查连线');
  for(const n of nodes){
    if(!n.id||!n.props||!n.layout||typeof n.name!=='string'||(n.props.childTasks!=null&&!Array.isArray(n.props.childTasks)))throw Error(invalid);
    if(['users','roles','depts','external'].includes(n.props.assigneeType))n.props.assignee='';
    for(const task of n.props.childTasks||[]){
      task.workflowId='';task.recipientIds=[];
    }
  }
  b.id='';b.tenantId='';b.ticketCategoryId='';
  const advanced=d.advancedSchema;
  const empty=createEmptyWorkflowFullDefinition().advancedSchema;
  advanced.permissionInfo=empty.permissionInfo;
  advanced.notificationInfo={...empty.notificationInfo,...advanced.notificationInfo,selectedChannelList:[]};
  advanced.customizationInfo={...empty.customizationInfo,label:advanced.customizationInfo?.label||{},
    hookInfoList:(advanced.customizationInfo?.hookInfoList||[]).map(h=>({...h,url:'',token:''}))};
  return d;
}

export function readPackage(raw:string){
  const file=JSON.parse(raw);
  if(file?.format!==format)throw Error(invalid);
  return portable(file.definition);
}

async function definition(id:string,version?:string){
  const res=await getWorkflowDetail(id,version);
  if(res.code!==0)throw Error(res.msg);
  return res.data.workflowFullDefination;
}

export function ExportWorkflow({id,version}:{id:string;version?:string}){
  const [busy,setBusy]=useState(false);
  const {showMessage}=useSnackbar();
  const save=async()=>{
    setBusy(true);
    try{
      const d=portable(await definition(id,version));
      const file=new Blob([JSON.stringify({format,definition:d})],{type:'application/json'});
      if(file.size>limit)throw Error('工作流超过草稿的 2 MB 限制');
      downloadFile(file,d.basicInfo.name+'-'+d.basicInfo.version+'.workflow.json');
      showMessage('已导出定义，目标环境需重新核对人员、子流程、通知与接口配置','success');
    }catch(e:any){showMessage(e.message||'导出失败','error');}finally{setBusy(false);}
  };
  return <Button disabled={busy} onClick={save}>{version?'导出版本':'导出工作流'}</Button>;
}

function LocalPeople({kind,ids,change}:{kind:string;ids:string[];change:(ids:string[])=>void}){
  return kind==='users'?<RemoteUserPicker label="目标用户" ids={ids} onChange={change}/>:
    <BranchOrganizationPicker kind={kind==='roles'?'role':'dept'} ids={ids} onChange={change}/>;
}

function LocalChild({task,change}:{task:any;change:(patch:any)=>void}){
  const [query,setQuery]=useState('');
  const [options,setOptions]=useState<any[]>([]);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let active=true;
    const timer=setTimeout(()=>getWorkflowList(query,1,100,'published').then(r=>{
      if(!active)return;
      if(r.code!==0)throw Error();
      setOptions(r.data.workflowInfoList.filter(row=>row.isActive!==false));
      setFailed(false);
    }).catch(()=>{if(active)setFailed(true);}),300);
    return ()=>{active=false;clearTimeout(timer);};
  },[query]);
  return <Stack spacing={1}>
    <Autocomplete size="small" options={options} filterOptions={rows=>rows}
      onInputChange={(_,v,reason)=>{if(reason==='input')setQuery(v);}}
      getOptionLabel={row=>row.name} isOptionEqualToValue={(a,b)=>a.workflowId===b.workflowId}
      onChange={(_,row)=>change({workflowId:row?.workflowId||'',workflowName:row?.name||''})}
      renderInput={params=><TextField {...params} error={failed} label={'子流程 · '+task.name}
        helperText={failed?'加载失败，请稍后在流程设计中设置':'保留字段映射，请核对目标字段及版本 '+(task.versionName||'当前发布版')}/>}/>
    {task.creationMode==='draft'&&<LocalPeople kind={task.recipientType||'users'} ids={task.recipientIds} change={recipientIds=>change({recipientIds})}/>}
  </Stack>;
}

export function ImportWorkflow({id=fresh,name}:{id?:string;name?:string}){
  const [draft,setDraft]=useState<IWorkflowFullDefinition|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const {showMessage}=useSnackbar();
  const navigate=useNavigate();
  const [target,setTarget]=useState<IWorkflowFullDefinition|null>(null);
  const [users,setUsers]=useState<string[]>([]);
  const [roles,setRoles]=useState<string[]>([]);
  const [confirmed,setConfirmed]=useState(false);
  const open=async(file:File)=>{
    setError('');setConfirmed(false);setTarget(null);
    if(file.size>limit){showMessage('仅支持 2 MB 以内的工作流文件','error');return;}
    setBusy(true);
    try{
      const parsed=readPackage(await file.text());
      const local=id===fresh?createEmptyWorkflowFullDefinition():await definition(id);
      setUsers(local.advancedSchema.permissionInfo.adminIdList||[]);
      setRoles(local.advancedSchema.permissionInfo.adminRoleIdList||[]);
      setTarget(local);setDraft(parsed);
    }catch(e:any){showMessage(e instanceof SyntaxError||e instanceof TypeError?invalid:e.message,'error');}
    finally{setBusy(false);}
  };
  const canSave=confirmed&&!!(users.length||roles.length)&&!!target;
  const patchNode=(id:string,patch:any)=>setDraft(old=>old&&({...old,processSchema:{...old.processSchema,
    nodeInfoList:old.processSchema.nodeInfoList.map(n=>n.id===id?{...n,props:{...n.props,...patch}}:n)}}));
  const save=async()=>{
    if(!draft||!target||!canSave)return;
    setBusy(true);
    try{

      const base=target.basicInfo;
      const d={...draft,advancedSchema:{...draft.advancedSchema,customizationInfo:{...draft.advancedSchema.customizationInfo},notificationInfo:{...draft.advancedSchema.notificationInfo}},importedWorkflow:true,importAsNewVersion:id!==fresh,basicInfo:{...draft.basicInfo,id:base.id,tenantId:base.tenantId,version:base.version,
        ticketCategoryId:base.ticketCategoryId||'',ticketCategoryName:base.ticketCategoryName||'',snPrefix:base.snPrefix||'SR-'}};
      d.advancedSchema.permissionInfo={...target.advancedSchema.permissionInfo,adminIdList:users,adminRoleIdList:roles};
      d.advancedSchema.customizationInfo.authorizedAppIdList=target.advancedSchema.customizationInfo.authorizedAppIdList;
      d.advancedSchema.notificationInfo.selectedChannelList=target.advancedSchema.notificationInfo?.selectedChannelList||[];
      const saved=await putWorkflowDraft(uuid(),0,JSON.stringify(d),id,base.version);
      navigate('/workflow/'+id+'?'+new URLSearchParams({draft_id:saved.id,version_name:base.version}));
    }catch(e:any){setError(e.message||'草稿保存失败');}finally{setBusy(false);}
  };
  return <>
    <Button disabled={busy} component="label" variant={name?'text':'outlined'}>{name?'导入新版':'导入工作流'}
      <input type="file" hidden accept=".json" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void open(file);}}/>
    </Button>
    <Dialog open={!!draft} fullWidth maxWidth="sm" onClose={()=>!busy&&setDraft(null)}>
      <DialogTitle>确认导入工作流</DialogTitle>
      <DialogContent dividers><Stack spacing={2}>
        {error&&<Alert severity="error">{error}</Alert>}
        <Typography>来源　{draft?.basicInfo.name} · {draft?.basicInfo.version}　{draft?.processSchema.nodeInfoList.length} 个节点 · {draft?.processSchema.edgeInfoList.length} 条连线</Typography>
        <Typography>目标　{name?name+' 的新版草稿':'独立的新工作流草稿'}</Typography>
        <Alert severity="info">只保存个人草稿，不覆盖已发布版本。进入编辑器后恢复该草稿，核对配置并填写新版本号后再发布。</Alert>
        <Typography fontWeight={600}>目标环境 · 流程管理员（人员或角色至少选一项）</Typography>
        <Typography variant="body2">{id===fresh?'请从当前租户选择管理员。':'已预填目标工作流当前默认版本的管理员。取消选中的人员或角色将不再获得新版的管理员授权。'}源文件中的管理员不会自动授权。</Typography>
        <RemoteUserPicker label="管理员人员" ids={users} onChange={ids=>{setUsers(ids);setConfirmed(false);setError('');}}/>
        <PermissionPicker label="管理员角色（工单角色）" kind="role" ids={roles} onChange={ids=>{setRoles(ids);setConfirmed(false);setError('');}}/>
        <FormControlLabel control={<Checkbox disabled={busy||(!users.length&&!roles.length)} checked={confirmed} onChange={(_,on)=>setConfirmed(on)}/>}
          label={`确认授权 ${users.length} 名人员、${roles.length} 个角色。角色成员变动实时生效，仅限本流程，不授予系统管理权限。`}/>
        <Alert severity="warning">工单类型、查看和干预权限、授权应用和通知渠道沿用目标配置或初始值。请重新绑定指定处理人、子工作流和接收人，检查字段映射、计时规则和外部数据源。钩子地址与令牌需重新填写。</Alert>
        {draft?.processSchema.nodeInfoList.filter(n=>['users','roles','depts','external','childticket'].includes(n.props.assigneeType)||n.type==='hook').map(n=>
          <Stack key={n.id} spacing={1}>
            <Typography variant="subtitle2">待核对节点 · {n.name}</Typography>
            {['users','roles','depts'].includes(n.props.assigneeType)&&<LocalPeople kind={n.props.assigneeType}
              ids={(n.props.assignee||'').split(',').filter(Boolean)} change={ids=>patchNode(n.id,{assignee:ids.join(',')})}/>}
            {n.props.childTasks?.map((task:any,i:number)=><LocalChild key={i} task={task} change={patch=>
              patchNode(n.id,{childTasks:n.props.childTasks.map((t:any,j:number)=>j===i?{...t,...patch}:t)})}/>)}
          </Stack>)}
      </Stack></DialogContent>
      <DialogActions><Button disabled={busy} onClick={()=>setDraft(null)}>取消</Button><Button variant="contained" disabled={busy||!canSave} onClick={save}>导入为草稿</Button></DialogActions>
    </Dialog>
  </>;
}
