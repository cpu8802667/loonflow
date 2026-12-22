import {Alert, Autocomplete, Box, Button, Checkbox, FormControlLabel, LinearProgress, MenuItem, Paper, Stack, TextField, Typography} from '@mui/material';
import {useEffect, useState} from 'react';
import apiClient from '../services/api';
import {downloadFile} from '../utils/downloadFile';

type Field = {id:string;name:string;type?:string};
type Version = Field & {category:string;categoryName:string;workflow:string;version:string};
const types:Record<string,string>={text:'文本',textarea:'多行文本',number:'数字',select:'下拉',radio:'单选',checkbox:'多选',date:'日期',time:'时间',datetime:'日期时间',user:'用户',department:'部门'};
const url='/api/v1.0/tickets/export';

export default function TicketReports(){
  const [versions,setVersions]=useState<Version[]>([]);
  const [basic,setBasic]=useState<Field[]>([]);
  const [fields,setFields]=useState<Field[]>([]);
  const [columns,setColumns]=useState<string[]>([]);
  const [custom,setCustom]=useState<string[]>([]);
  const [filter,setFilter]=useState({category:'',workflow:'',version:'',state:'',start:'',end:''});
  const [count,setCount]=useState<number|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [search,setSearch]=useState('');
  useEffect(()=>{
    apiClient.get(url).then(({data})=>{
      if(data.code!==0)throw Error(data.msg);
      setVersions(data.data.versions);setBasic(data.data.basic);
      setColumns(data.data.basic.filter((f:Field)=>f.id!=='id').map((f:Field)=>f.id));
    }).catch(e=>setError(e.message));
  },[]);
  useEffect(()=>{
    if(!basic.length)return;
    let active=true;
    setCount(null);setError('');setFields([]);
    apiClient.post(url,{...filter,preview:true,includeFields:!!filter.workflow}).then(({data})=>{
      if(!active)return;
      if(data.code!==0)throw Error(data.msg);
      setCount(data.data.count);setFields(data.data.fields);
      setCustom(old=>old.filter(k=>data.data.fields.some((f:Field)=>f.id===k)));
    }).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[filter,basic]);
  const changeWorkflow=(workflow:string,category=filter.category)=>{
    setSearch('');setCustom([]);setFields([]);setCount(null);
    setFilter({...filter,category,workflow,version:''});
  };
  const download=async()=>{
    setBusy(true);setError('');
    try{
      const {data}=await apiClient.post(url,{...filter,custom,basic:columns},{responseType:'blob'});
      if(!data.type.startsWith('text/csv'))throw Error(JSON.parse(await data.text()).msg||'导出失败');
      downloadFile(data,'工单报表-'+new Date().toLocaleDateString('sv-SE')+'.csv');
    }catch(e:any){setError(e.message);}finally{setBusy(false);}
  };
  const group=(title:string,list:Field[],checked:string[],set:(v:string[])=>void)=>{
    const ids=list.map(f=>f.id);
    return <Box>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Typography fontWeight={600}>{title} · 已选 {checked.length}</Typography>
        <Button onClick={()=>set(Array.from(new Set([...checked,...ids])))}>全选当前</Button>
        <Button onClick={()=>set([])}>清空</Button>
      </Stack>
      <Box sx={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(235px,1fr))',maxHeight:350,overflow:'auto'}}>
        {list.map(f=><FormControlLabel key={f.id} control={<Checkbox checked={checked.includes(f.id)} onChange={(_,on)=>set(on?[...checked,f.id]:checked.filter(k=>k!==f.id))}/>} label={f.name+(f.type?' · '+types[f.type]:'')}/>)}
      </Box>
    </Box>;
  };
  const categories=new Map(versions.filter(v=>v.category).map(v=>[v.category,v.categoryName]));
  const workflows=Array.from(new Map(versions.slice().reverse().filter(v=>!filter.category||v.category===filter.category).map(v=>[v.workflow,v])).values());
  return <Paper variant="outlined" sx={{p:3}}><Stack spacing={2}>
    <Typography variant="h5">工单报表</Typography>
    <Typography variant="body2">默认导出可见工单的基础字段。选择工作流后，可勾选该流程的自定义字段。</Typography>
    <Box sx={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:2}}>
      <TextField select size="small" label="工单大类" value={filter.category} onChange={e=>changeWorkflow('',e.target.value)}>
        <MenuItem value="">全部大类</MenuItem>{Array.from(categories).map(([k,v])=><MenuItem key={k} value={k}>{v}</MenuItem>)}
      </TextField>
      <Autocomplete size="small" options={workflows} getOptionLabel={v=>v.name} value={workflows.find(v=>v.workflow===filter.workflow)||null}
        renderInput={params=><TextField {...params} label="工作流" placeholder="全部工作流"/>} onChange={(_,v)=>changeWorkflow(v?.workflow||'')}/>
      <TextField select size="small" disabled={!filter.workflow} label="工作流版本" value={filter.version} onChange={e=>setFilter({...filter,version:e.target.value})}>
        <MenuItem value="">全部版本</MenuItem>{versions.filter(v=>v.workflow===filter.workflow&&(!filter.category||v.category===filter.category)).map(v=><MenuItem key={v.id} value={v.id}>{v.version}</MenuItem>)}
      </TextField>
      <TextField select size="small" label="工单状态" value={filter.state} onChange={e=>setFilter({...filter,state:e.target.value})}>
        {Object.entries({'':'全部状态',in_draft:'草稿中','on-going':'处理中',finished:'已办结',closed:'已关闭',force_closed:'强制关闭',withdrawn:'已撤回',rejected:'已驳回'}).map(([k,v])=><MenuItem key={k} value={k}>{v}</MenuItem>)}
      </TextField>
      {(['start','end'] as const).map(k=><TextField key={k} size="small" type="date" label={k==='start'?'创建开始日期':'创建结束日期'} InputLabelProps={{shrink:true}} value={filter[k]} onChange={e=>setFilter({...filter,[k]:e.target.value})}/>)}
    </Box>
    {group('基础字段',basic,columns,setColumns)}
    {filter.workflow&&count!==null&&(fields.length?<Stack spacing={1}>
      <TextField size="small" label="搜索自定义字段" value={search} onChange={e=>setSearch(e.target.value)}/>
      {group('自定义字段',fields.filter(f=>f.name.includes(search.trim())),custom,setCustom)}
      <Typography variant="body2" color="text.secondary">仅显示可导出的常规字段，未授权或不适用的值留空。最多选择 80 个自定义字段。</Typography>
    </Stack>:<Typography variant="body2" color="text.secondary">当前筛选范围内没有可导出的自定义字段。</Typography>)}
    {error&&<Alert severity="error">{error}</Alert>}
    {count===null&&!error&&<LinearProgress/>}
    {count!==null&&<Stack direction="row" alignItems="center" spacing={2}>
      <Button variant="contained" disabled={busy||!count||count>10000||custom.length>80||(!columns.length&&!custom.length)} onClick={download}>{busy?'正在导出':'导出 CSV'}</Button>
      <Typography>匹配 {count} 单 · 已选 {columns.length+custom.length} 列 {count>10000?'请缩小日期范围':custom.length>80?'请减少自定义字段':''}</Typography>
    </Stack>}
  </Stack></Paper>;
}
