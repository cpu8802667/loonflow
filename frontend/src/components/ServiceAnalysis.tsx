import ServiceImprovements from './ServiceImprovements';
import {Tab, Tabs} from '@mui/material';
import {TimelineSummary, StageFlag, stageStyle, quality} from './TimelineSummary';
import { useEffect, useRef, useState } from 'react';
import { Alert, Autocomplete, Box, Breadcrumbs, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Link, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import apiClient from '../services/api';
import FieldSearch from './Ticket/TicketList/FieldSearch';
import RemoteUserPicker from './commonComponents/RemoteUserPicker';
const metricLabels: Record<string,string> = { rate:'达标率', overdue:'超时量', count:'工单量', mean:'平均耗时', median:'中位耗时', p90:'P90耗时', backlog:'积压量', rework_rate:'返工率' };
const dimensions: Record<string,string> = { service:'服务目录', stage:'业务阶段', node:'具体节点', department:'负责部门', group:'处理组', version:'工作流版本', priority:'优先级', day:'日期趋势' };
const dateValue=(day:Date) => day.toLocaleDateString('sv-SE', { timeZone:'Asia/Shanghai' });
const today=()=>dateValue(new Date());
const defaults=() => ({ start:dateValue(new Date(Date.now()-29*86400000)), end:today(), mode:'finished', basis:'closed', dimension:'service', measure:'overall', metric:'rate', chart:'bar', comparison:'none', compareStart:'', compareEnd:'', workflow:'', version:'', service:'', stage:'', node:'', department:'', group:'', priorityField:'', priorityValue:'', priorityUnset:false, customFilters:[] as any[], status:'all' });
const when=(v?:string)=>v?new Date(v).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—';
const display=(value:any,metric:string)=>value == null?'暂无数据':['mean','median','p90'].includes(metric)?`${(value/3600).toFixed(2)} 小时`:['rate','rework_rate'].includes(metric)?`${value.toFixed(1)}%`:String(value);
function Chart({ result, config, drill, tickets }:any) {
  const frame=useRef<HTMLDivElement>(null);
  const [width,setWidth]=useState(720);
  useEffect(()=>{
    if(!frame.current || typeof ResizeObserver==='undefined')return;
    const observer=new ResizeObserver(([entry])=>setWidth(Math.max(260,entry.contentRect.width)));
    observer.observe(frame.current);
    return ()=>observer.disconnect();
  },[config.chart,config.dimension]);
  const key=config.metric;const value=(g:any)=>key==='rate' && config.mode==='ongoing'?g.overdueRate:g[key==='rework_rate'?'reworkRate':key];
  const groups=config.chart==='ranking'?[...result.groups].sort((a:any,b:any)=>(value(b)||0)-(value(a)||0)):result.groups;
  const previous=result.comparison?.groups||[];const previousGroup=(key:string)=>previous.find((g:any)=>g.key===key);
  const max=Math.max(['rate','rework_rate'].includes(key)?100:1,...groups.map((g:any)=>value(g)||0),...previous.map((g:any)=>value(g)||0));
  if(config.chart==='table')return null;
  if(config.chart==='distribution')return <Stack spacing={1}>{(config.metric==='backlog'?result.aging:result.distribution).map((b:any)=><Box key={b.label} sx={{display:'flex',gap:2,alignItems:'center'}}><Typography sx={{width:100}}>{b.label}</Typography><LinearProgress variant="determinate" value={b.count/Math.max(1,config.metric==='backlog'?result.summary.backlog:result.summary.timedSamples)*100} sx={{flex:1,height:10,borderRadius:2}} /><Typography>{b.count} {config.metric==='backlog'?'单':'个区间样本'}</Typography></Box>)}</Stack>;
  if(config.chart==='trend' && config.dimension==='day') {
    const day=(text:string)=>new Date(`${text}T00:00:00+08:00`).getTime()/86400000;
    const origin=day(config.start),priorOrigin=result.comparison?day(result.comparison.config.start):origin;
    const extent=Math.max(1,day(config.end)-origin,result.comparison?day(result.comparison.config.end)-priorOrigin:0);
    const x=(g:any,start:number)=>80+(day(g.key)-start)/extent*(width-118);
    const y=(g:any)=>205-(value(g)||0)/max*180;
    const lines=(data:any[],start:number)=>{
      const parts:string[][]=[];let last=-2;
      data.forEach(g=>{const point=day(g.key)-start;if(value(g)==null||!Number.isFinite(point)){last=-2;return;}if(point!==last+1)parts.push([]);parts[parts.length-1].push(`${x(g,start)},${y(g)}`);last=point;});
      return parts;
    };
    const steps=Math.min(Math.floor(extent),Math.max(1,Math.floor((width-118)/88)));
    return <Box ref={frame}>
      <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap">
        <Typography variant="caption" color="primary">● 本期</Typography>
        {result.comparison&&<Typography variant="caption" color="warning.dark">◆ 对比期 · 按周期天数对齐</Typography>}
        <Typography variant="caption" color="text.secondary">断线表示日期缺少样本，点击蓝点下钻</Typography>
      </Stack>
      <svg width="100%" height="245" aria-label="日期趋势" style={{fontSize:12,fill:'#54667a'}}>
      {[0,1,2,3,4].map(i=><g key={i}><line x1={80} x2={width-38} y1={205-i*45} y2={205-i*45} stroke="#e4eaf1" strokeDasharray="4 3"/><text x={72} y={209-i*45} textAnchor="end">{display(max*i/4,key).replace(' 小时','h')}</text></g>)}
      {Array.from({length:steps+1},(_,i)=>Math.round(i*extent/steps)).map(offset=>
        <text key={offset} x={80+offset/extent*(width-118)} y={230} textAnchor="middle">{result.comparison?'第'+(offset+1)+'天':new Date(Date.parse(config.start)+offset*86400000).toISOString().slice(5,10)}</text>)}
      {lines(previous,priorOrigin).map((points,i)=><polyline key={'prior'+i} fill="none" stroke="#ed880e" strokeWidth="2" strokeDasharray="5 4" points={points.join(' ')}/>)}
      {lines(groups,origin).map((points,i)=><polyline key={i} fill="none" stroke="#1976d2" strokeWidth="2" points={points.join(' ')}/>)}
      {previous.filter((g:any)=>value(g)!=null).map((g:any)=><rect key={g.key} transform={`translate(${x(g,priorOrigin)},${y(g)}) rotate(45)`} x="-4" y="-4" width="8" height="8" fill="#ed880e"><title>对比期 {g.key} · {display(value(g),key)} · {g.count} 单</title></rect>)}
      {groups.filter((g:any)=>value(g)!=null).map((g:any)=><circle key={g.key} cx={x(g,origin)} cy={y(g)} r={extent>100?2:4} stroke="transparent" strokeWidth={8} fill="#1976d2" tabIndex={0} role="button" aria-label={g.key+' '+display(value(g),key)} onKeyDown={e=>{if(e.key==='Enter')drill(g);}} onClick={()=>drill(g)} style={{cursor:'pointer'}}><title>{g.key} · {display(value(g),key)} · {g.count} 单</title></circle>)}





    </svg></Box>;
  }
  return <Stack spacing={1}>{config.chart==='stacked'&&<Typography variant="caption" color="text.secondary">绿色为达标，红色为超时，灰色为其他状态。点击红色区段查看超时工单。</Typography>}{groups.map((g:any)=><Box key={g.key} sx={{display:'flex',gap:2,alignItems:'center'}}><Button onClick={()=>drill(g)} sx={{width:{xs:88,md:160},justifyContent:'flex-start'}}>{g.label}</Button>{config.chart==='stacked'?<Box sx={{flex:1,display:'flex',height:14,borderRadius:2,overflow:"hidden",bgcolor:'#eee'}}><Box title={`达标 ${g.met}`} sx={{width:`${g.met/Math.max(1,g.count)*100}%`,bgcolor:'success.main'}} /><Box component="button" aria-label={`${g.label}超时`} onClick={()=>tickets(g)} title={`超时 ${g.overdue}`} sx={{width:`${g.overdue/Math.max(1,g.count)*100}%`,border:0,p:0,bgcolor:'error.main',cursor:'pointer'}} /></Box>:<LinearProgress variant="determinate" value={(value(g)||0)/max*100} sx={{flex:1,height:10,borderRadius:1}} />}<Stack sx={{minWidth:{xs:80,md:140}}}><Typography>{display(value(g),key)}</Typography>{result.comparison&&<Typography variant="caption" color="text.secondary">对比期：{previousGroup(g.key)?display(value(previousGroup(g.key)),key):'无同组样本'}</Typography>}</Stack></Box>)}</Stack>;
}
export default function ServiceAnalysis({initialImprove=false}:{initialImprove?:boolean}) {
  const [improving,setImproving]=useState(initialImprove);
  useEffect(()=>setImproving(initialImprove),[initialImprove]);
  const [focusId,setFocusId]=useState('');
  const [expanded,setExpanded]=useState(false);
  const detailAnchor=useRef<HTMLDivElement>(null);
  const [config,setConfig]=useState<any>(defaults),[result,setResult]=useState<any>(null),[meta,setMeta]=useState<any>(null),[reports,setReports]=useState<any[]>([]),[saved,setSaved]=useState<any>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[path,setPath]=useState<any[]>([]),[detail,setDetail]=useState<any>(null),[detailConfig,setDetailConfig]=useState<any>(null),[timeline,setTimeline]=useState<any>(null),[fields,setFields]=useState<any[]>([]);
  const [saveOpen,setSaveOpen]=useState(false),[name,setName]=useState(''),[visibility,setVisibility]=useState('personal'),[team,setTeam]=useState('');
  const [planOpen,setPlanOpen]=useState(false),[plan,setPlan]=useState<any>({name:'',problem:'',target:'',deadline:today(),ownerId:''});
  const navigate=useNavigate();const serial=useRef(0);const resultAnchor=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(result)resultAnchor.current?.scrollIntoView?.({behavior:'smooth',block:'start'});},[result]);
  useEffect(()=>{if(detail)detailAnchor.current?.scrollIntoView?.({behavior:'smooth',block:'start'});},[detail]);
  const loadReports=()=>apiClient.get('/api/v1.0/tickets/analysis/reports').then(r=>{if(r.data.code===0)setReports(r.data.data.items);});
  useEffect(()=>{let stopped=false;apiClient.get('/api/v1.0/tickets/analysis').then(r=>{if(stopped)return;if(r.data.code!==0)throw Error(r.data.msg);setMeta(r.data.data);}).catch(e=>{if(!stopped)setError(e.message);});loadReports().catch(()=>{});return()=>{stopped=true;serial.current=-1;};},[]);
  useEffect(()=>{let stopped=false;setFields([]);if(config.workflow && meta)apiClient.get('/api/v1.0/tickets/search_fields',{params:{workflowId:config.workflow,versionId:config.version||undefined,category:meta.category}}).then(r=>{if(!stopped && r.data.code===0)setFields(r.data.data.fields.filter((f:any)=>['text','select','radio'].includes(f.type)));}).catch(()=>{});return()=>{stopped=true;};},[config.workflow,config.version,meta]);
  const execute=async(operation:string,payload:any)=>{const res=await apiClient.post('/api/v1.0/tickets/analysis',{operation,...payload});if(res.data.code!==0)throw Error(res.data.msg);return res.data.data;};
  const analyze=async(next:any)=>{const id=++serial.current;setBusy(true);setError('');setDetail(null);setTimeline(null);try{const data=await execute('run',{config:next});if(id===serial.current){setResult(data);setConfig(data.config);}}catch(e:any){if(id===serial.current){setError(e.message);setResult(null);}}finally{if(id===serial.current)setBusy(false);}};
  const details=async(next:any,page=1)=>{const id=++serial.current;setBusy(true);setError('');try{const data=await execute('details',{config:next,page});if(id===serial.current){setDetail(data);setDetailConfig(next);}}catch(e:any){if(id===serial.current)setError(e.message);}finally{if(id===serial.current)setBusy(false);}};
  const nextConfig=(g:any)=>{const current=result.config;const next={...current};if(current.dimension==='service'){next.service=g.key;next.dimension='stage';next.measure='overall';}else if(current.dimension==='stage'){next.stage=g.key;next.dimension='node';}else if(current.dimension==='node'){next.node=g.key;}else if(current.dimension==='department'){next.department=g.key;}else if(current.dimension==='group'){next.group=g.key;}else if(current.dimension==='version'){next.version=g.key;next.dimension='stage';}else if(current.dimension==='priority'){next.priorityValue=g.key==='unset'?'':g.key;next.priorityUnset=g.key==='unset';next.dimension='stage';}else if(current.dimension==='day'){next.start=g.key;next.end=g.key;next.chart='bar';next.dimension=current.measure==='response'?'service':'stage';}return next;};
  const drill=(g:any)=>{const next=nextConfig(g);setPath(p=>[...p,{previous:result.config,config:next,label:g.label}]);if(['node','department','group'].includes(result.config.dimension))details(next);else analyze(next);};
  const overdue=(g:any)=>{const next={...nextConfig(g),status:'overdue'};if(result.config.dimension==='stage')next.dimension='stage';details(next);};
  const back=(index:number)=>{const entry=path[index];setPath(path.slice(0,index+1));analyze(entry.config);};
  const update=(patch:any)=>setConfig((c:any)=>({...c,...patch}));
  const save=async(asNew=false)=>{setBusy(true);setError('');try{const res=await apiClient.post('/api/v1.0/tickets/analysis/reports',{id:asNew?undefined:saved?.id,revision:asNew?undefined:saved?.revision,name,visibility,teamId:team||undefined,config:result.config});if(res.data.code!==0)throw Error(res.data.msg);setSaved(res.data.data);setSaveOpen(false);await loadReports();}catch(e:any){setError(e.message);}finally{setBusy(false);}};
  const createPlan=async()=>{setBusy(true);setError('');try{const res=await apiClient.post('/api/v1.0/tickets/analysis/improvements',{...plan,reportId:saved?.id,config:result.config});if(res.data.code!==0)throw Error(res.data.msg);setPlanOpen(false);setFocusId(res.data.data.id);setImproving(true);}catch(e:any){setError(e.message);}finally{setBusy(false);}};
  const metricLabel=(result?.config||config).metric==='rate'&&(result?.config||config).mode==='ongoing'?'在途超时率':metricLabels[(result?.config||config).metric];
  const workflows=Array.from(new Map((meta?.versions||[]).map((v:any)=>[v.workflowId,{id:v.workflowId,name:v.workflowName}])).values()) as any[];
  return <Stack spacing={2}>
    <Paper variant="outlined" sx={{px:2,pt:2}}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap">
        <Typography variant="h6" fontWeight={650}>SLA 服务改进</Typography>
        <Typography color="text.secondary" variant="body2">发现问题　→　制定计划　→　执行措施　→　检查效果　→　固化改进</Typography>
      </Stack>
      <Tabs value={improving?1:0} onChange={(_,v)=>setImproving(v===1)}>
        <Tab label="服务分析"/>{(meta?.canImprove||initialImprove)&&<Tab label="持续改进"/>}
      </Tabs>
    </Paper>
    {improving?<ServiceImprovements focusId={focusId} onFocus={setFocusId} onAnalyze={next=>{
      setImproving(false);
      if(next){setSaved(null);setExpanded(true);setPath([]);setConfig(next);analyze(next);}
    }}/>:<>
    <Paper variant="outlined" sx={{p:3}}><Stack spacing={2}>

      {error&&<Alert severity="error">{error}</Alert>}{busy&&<LinearProgress />}
      <Stack direction="row" gap={2} flexWrap="wrap"><Autocomplete sx={{minWidth:240}} options={reports} value={saved} getOptionLabel={r=>`${r.name} · ${r.visibility==='personal'?'个人':r.visibility==='team'?'团队':'管理'}`} isOptionEqualToValue={(a,b)=>a.id===b.id} onChange={(_,r)=>{setSaved(r);if(r){setExpanded(!!(r.config.version||r.config.department||r.config.group||r.config.customFilters?.length||r.config.priorityField));setConfig(r.config);setPath([]);analyze(r.config);}}} renderInput={p=><TextField {...p} size="small" label="已存报表" />} /><Button onClick={()=>{setSaved(null);setConfig(defaults());setResult(null);setDetail(null);setPath([]);}}>新建报表</Button><Button onClick={()=>update({start:dateValue(new Date(Date.now()-6*86400000)),end:today()})}>最近七天</Button><Button onClick={()=>update({start:today().slice(0,7)+'-01',end:today()})}>本月</Button><Button onClick={()=>{const [year,month]=today().split('-');const first=String(Math.floor((Number(month)-1)/3)*3+1).padStart(2,'0');update({start:`${year}-${first}-01`,end:today()});}}>本季</Button></Stack>
      <Box sx={{display:'grid',gridTemplateColumns:{xs:'1fr',md:'repeat(4,1fr)'},gap:1.5}}>
        <TextField size="small" label="开始日期" type="date" value={config.start} onChange={e=>update({start:e.target.value})} InputLabelProps={{shrink:true}} /><TextField size="small" label="结束日期" type="date" value={config.end} onChange={e=>update({end:e.target.value})} InputLabelProps={{shrink:true}} />
        <TextField size="small" select label="分析对象" value={config.mode} onChange={e=>update({mode:e.target.value,basis:e.target.value==='ongoing'?'submitted':'closed'})}><MenuItem value="finished">正常办结</MenuItem><MenuItem value="ongoing">在途工单</MenuItem></TextField>
        <TextField size="small" select label="时间口径" value={config.basis} onChange={e=>update({basis:e.target.value})}>{Object.entries({submitted:'提交时间',closed:'办结时间',entered:'进入阶段时间',calculated:'统计截至时间（最近快照）'}).filter(([k])=>config.mode!=='ongoing'||k!=='closed').map(([k,v])=><MenuItem key={k} value={k}>{v}</MenuItem>)}</TextField>
        <TextField size="small" select label="服务目录" value={config.service} onChange={e=>update({service:e.target.value})}><MenuItem value="">全部可见服务</MenuItem>{meta?.services.map((s:any)=><MenuItem key={s.code} value={s.code}>{s.name}</MenuItem>)}</TextField>
        <TextField size="small" select label="工作流" value={config.workflow} onChange={e=>update({workflow:e.target.value,version:'',customFilters:[],priorityField:'',priorityValue:''})}><MenuItem value="">全部可见工作流</MenuItem>{workflows.map(w=><MenuItem key={w.id} value={w.id}>{w.name}</MenuItem>)}</TextField>

        <TextField size="small" select label="计时指标" value={config.measure||'overall'} onChange={e=>update({measure:e.target.value,stage:'',node:'',dimension:e.target.value==='response'?'service':config.dimension})}><MenuItem value="overall">整体办结／所选阶段</MenuItem><MenuItem value="response">首次有效响应</MenuItem></TextField>
        <TextField size="small" select label="分组维度" value={config.dimension} onChange={e=>update({dimension:e.target.value,chart:e.target.value==='day'?'trend':config.chart==='trend'?'bar':config.chart})}>{Object.entries(dimensions).map(([k,v])=><MenuItem key={k} value={k}>{v}</MenuItem>)}</TextField>
        <TextField size="small" select label="分析指标" value={config.metric} onChange={e=>update({metric:e.target.value})}>{Object.entries(metricLabels).map(([k,v])=><MenuItem key={k} value={k}>{k==='rate'&&config.mode==='ongoing'?'在途超时率':v}</MenuItem>)}</TextField>
        <TextField size="small" select label="图表类型" value={config.chart} onChange={e=>update({chart:e.target.value,dimension:e.target.value==='trend'?'day':config.dimension})}>{Object.entries({bar:'柱状图',trend:'趋势图',stacked:'状态堆叠',distribution:'耗时分布',ranking:'分组排名',table:'明细表'}).map(([k,v])=><MenuItem key={k} value={k}>{v}</MenuItem>)}</TextField>
        <TextField size="small" select label="对比方式" value={config.comparison} onChange={e=>update({comparison:e.target.value})}><MenuItem value="none">不对比</MenuItem><MenuItem value="previous">上一周期</MenuItem><MenuItem value="custom">自选历史区间</MenuItem></TextField>
        {config.comparison==='custom'&&<><TextField size="small" type="date" label="对比开始" InputLabelProps={{shrink:true}} value={config.compareStart} onChange={e=>update({compareStart:e.target.value})} /><TextField size="small" type="date" label="对比结束" InputLabelProps={{shrink:true}} value={config.compareEnd} onChange={e=>update({compareEnd:e.target.value})} /></>}
      </Box><Button sx={{alignSelf:'start'}} onClick={()=>setExpanded(!expanded)}>{expanded?'收起筛选':'更多筛选'} · 版本、部门、处理组与表单字段</Button><Box sx={{display:expanded?'grid':'none',gridTemplateColumns:{xs:'1fr',md:'repeat(4,1fr)'},gap:1.5}}>
        <TextField size="small" select label="工作流版本" value={config.version} onChange={e=>update({version:e.target.value,customFilters:[],priorityField:'',priorityValue:''})}><MenuItem value="">全部版本</MenuItem>{meta?.versions.filter((v:any)=>!config.workflow||v.workflowId===config.workflow).map((v:any)=><MenuItem key={v.versionId} value={v.versionId}>{v.workflowName} · {v.versionName}</MenuItem>)}</TextField>
        <TextField size="small" select label="负责部门" value={config.department} onChange={e=>update({department:e.target.value})}><MenuItem value="">全部可见部门</MenuItem><MenuItem value="unassigned">未分配部门</MenuItem>{meta?.departments.map((d:any)=><MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}</TextField>
        <TextField size="small" select label="处理组筛选" value={config.group||''} onChange={e=>update({group:e.target.value})}><MenuItem value="">全部可见处理组</MenuItem><MenuItem value="unassigned">未分配处理组</MenuItem>{meta?.roles?.map((r:any)=><MenuItem key={r.id} value={r.id}>{r.name}</MenuItem>)}</TextField>

        {config.workflow&&<TextField size="small" select label="优先级字段（可选）" value={config.priorityField} onChange={e=>update({priorityField:e.target.value,priorityValue:''})} helperText="指定表单中代表优先级的字段，支持按字段筛选或分组。"><MenuItem value="">不指定</MenuItem>{fields.map(f=><MenuItem key={f.id} value={f.id}>{f.name}</MenuItem>)}</TextField>}
      </Box>
      <Stack direction="row" gap={1} flexWrap="wrap">{config.stage&&<Chip label={`阶段：${meta?.categories?.find((c:any)=>c.category===config.stage)?.categoryName||config.stage}`} onDelete={()=>update({stage:'',node:''})} />}{config.node&&<Chip label="已限定具体节点" onDelete={()=>update({node:''})} />}{config.priorityUnset&&<Chip label="仅优先级未设置" onDelete={()=>update({priorityUnset:false})} />}{config.status!=='all'&&<Chip label={config.status==='overdue'?'仅看超时':config.status==='risk'?'仅看风险':'仅看挂起'} onDelete={()=>update({status:'all'})} />}</Stack>
<Box hidden={!expanded}>      <FieldSearch workflowId={config.workflow||undefined} category={meta?.category||'relation'} value={config.customFilters} onChange={value=>update({customFilters:value})} onApply={()=>{setPath([]);analyze(config);}} onClear={()=>update({customFilters:[]})} /></Box>
      <Stack direction="row" gap={1} flexWrap="wrap"><Button variant="contained" disabled={busy||!meta} onClick={()=>{setPath([]);analyze(config);}}>开始分析</Button></Stack>
    </Stack></Paper>
    {result&&<Paper ref={resultAnchor} variant="outlined" sx={{p:3,scrollMarginTop:80}}><Stack spacing={2}>
      {result.diagnostics&&<Alert severity="warning"><Stack spacing={1}><Typography fontWeight={600}>查询已完成，暂无可分析数据</Typography><Typography>{result.diagnostics.message}</Typography><Typography variant="body2">可见工单 {result.diagnostics.counts.visibleTickets} 张，其中所选分析对象 {result.diagnostics.counts.modeTickets} 张；已有SLA记录 {result.diagnostics.counts.withSla} 张，尚未采集 {result.diagnostics.counts.withoutSla} 张，已匹配有效标准 {result.diagnostics.counts.boundSla} 张。涉及 {result.diagnostics.scopeWorkflows} 个工作流，当前已配置生效标准 {result.diagnostics.configuredWorkflows} 个。</Typography><Typography variant="caption">{result.diagnostics.scopeNote}</Typography>{result.diagnostics.steps.map((step:string)=><Typography key={step} variant="body2">{step}</Typography>)}{result.diagnostics.canConfigure&&<Button sx={{alignSelf:'flex-start'}} onClick={()=>navigate('/service/catalog')}>检查服务标准</Button>}</Stack></Alert>}
<Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}><Box sx={{flex:1}}>      <Breadcrumbs><Link component="button" onClick={()=>{if(path.length){const root=path[0].previous;setPath([]);analyze(root);}else analyze(result.config);}}>服务总体</Link>{path.map((entry,i)=><Link key={i} component="button" onClick={()=>back(i)}>{entry.label}</Link>)}<Typography>{detail?'工单明细':dimensions[result.config.dimension]}</Typography></Breadcrumbs></Box>{result&&<><Button disabled={busy} onClick={()=>{setName(saved?.name||'');setVisibility(saved?.visibility||'personal');setTeam(saved?.teamId||'');setSaveOpen(true);}}>保存报表</Button>{meta?.canImprove&&<Button disabled={busy||result.config.mode!=='finished'||!result.summary.timedSamples} onClick={()=>{setPlan({name:saved?.name||'',problem:result.observations[0]?.text||'',target:'',ownerId:'',deadline:today()});setPlanOpen(true);}}>创建改进</Button>}<Button disabled={!result.summary.count||busy} onClick={()=>details(result.config)}>工单明细</Button><Button onClick={()=>update({stage:'',node:'',department:'',group:'',status:'all',priorityValue:'',priorityUnset:false})}>清除下钻</Button></>}</Stack>
      <Typography variant="body2" color="text.secondary">{result.config.start} 至 {result.config.end}，按{({closed:'办结时间',submitted:'提交时间',entered:'进入阶段时间',calculated:'最近计算时间'} as any)[result.config.basis]}统计，{result.config.mode==='finished'?'正常办结':'在途'} {result.summary.count} 单（范围内已有SLA记录 {result.summary.eligibleTickets??result.summary.count} 单）；可用耗时样本 {result.summary.timedSamples}，有效评估 {result.summary.evaluated} 单，{result.config.mode==='ongoing'?'在途超时率':'达标率'} {display(result.config.mode==='ongoing'?result.summary.overdueRate:result.summary.rate,'rate')}。截至 {when(result.oldestCalculation)}。</Typography>
<Box sx={{display:'grid',gridTemplateColumns:{xs:'repeat(2,1fr)',md:'repeat(6,1fr)'},gap:1}}>
      {['rate','overdue','mean','median','p90',result.config.mode==='ongoing'?'backlog':'rework_rate'].map(k=>{
        const ongoing=k==='rate'&&result.config.mode==='ongoing';
        const n=result.summary[ongoing?'overdueRate':k==='rework_rate'?'reworkRate':k];
        const alert=(ongoing||k==='overdue')&&n>0;
        return <Box key={k} sx={{p:1.5,borderRadius:1,bgcolor:alert?'#fff2ef':'#f4f7fb'}}>
          <Typography variant="body2" color="text.secondary">{ongoing?'在途超时率':metricLabels[k]}</Typography>
          <Typography fontSize={20} fontWeight={650} color={alert?'error.dark':'text.primary'}>{display(n,k)}</Typography>
        </Box>;
      })}
      </Box>
      {result.comparison&&<Alert severity="warning">对比 {result.comparison.config.start} 至 {result.comparison.config.end}，样本 {result.comparison.summary.count} 单，P90 {display(result.comparison.summary.p90,'p90')}，达标率 {display(result.comparison.summary.rate,'rate')}。{result.comparison.commitmentsChanged?'服务承诺或样本服务构成发生变化，不能仅凭达标率认定改进。':'服务承诺版本集合一致；服务占比、复杂程度和协作差异仍可能不同。'}</Alert>}
      <Typography fontWeight={650}>{result.config.chart==='distribution'?(result.config.metric==='backlog'?'积压账龄':'耗时分布'):metricLabel} · {dimensions[result.config.dimension]}</Typography>
      <Chart result={result} config={result.config} drill={drill} tickets={overdue} />
      <Box sx={{overflowX:'auto'}}><Table size="small"><TableHead><TableRow>{['分组','工单样本','达标率／在途超时率','超时量','P90','分析'].map(x=><TableCell key={x}>{x}</TableCell>)}</TableRow></TableHead><TableBody>{!result.groups.length&&<TableRow><TableCell colSpan={6}>暂无符合条件的图表样本，请查看上方原因说明。</TableCell></TableRow>}{result.groups.map((g:any)=><TableRow key={g.key}><TableCell><Button onClick={()=>drill(g)}>{g.label}</Button></TableCell><TableCell>{g.count} 单 / {g.samples} 区间</TableCell><TableCell>{display(result.config.mode==='ongoing'?g.overdueRate:g.rate,'rate')}</TableCell><TableCell><Button color="error" onClick={()=>overdue(g)}>{g.label}超时 {g.overdue}</Button></TableCell><TableCell>{display(g.p90,'p90')}</TableCell><TableCell><Button onClick={()=>drill(g)}>下钻分析</Button></TableCell></TableRow>)}</TableBody></Table></Box>
      {result.observations.length>0&&<Typography fontWeight={650}>初步结论</Typography>}{result.observations.map((o:any,i:number)=><Alert key={i} severity="info">{o.text} 样本 {o.sample} 单。{o.uncertainty}{o.evidenceConfig&&<Button onClick={()=>details({...o.evidenceConfig,dimension:'stage'})}>查看证据</Button>}</Alert>)}
<details><summary style={{cursor:"pointer"}}>统计口径与说明</summary><Stack spacing={1}>      {result.warnings.map((w:string)=><Typography key={w} variant="caption" color="text.secondary">{w}</Typography>)}</Stack></details>
    </Stack></Paper>}
    {detail&&<Paper ref={detailAnchor} variant="outlined" sx={{p:3,scrollMarginTop:80}}><Stack spacing={2}><Typography variant="h6">工单明细 · {detail.total} 单</Typography><Typography variant="caption">当前处理人和分配时间来自尚未结束的所选节点分派；等待时长为自然跨度，截至明示的计算快照，不等于扣除挂起后的服务耗时。</Typography><Box sx={{overflowX:'auto'}}><Table size="small"><TableHead><TableRow>{['编号／标题','当前处理人','分配时间','最后操作','等待时长','父子关联','操作'].map(v=><TableCell key={v}>{v}</TableCell>)}</TableRow></TableHead><TableBody>{detail.items.map((item:any)=><TableRow key={item.id}><TableCell>{item.sn}<br/>{item.title}</TableCell><TableCell>{item.handlers.map((u:any)=>u.name).join('、')||'无当前分派'}</TableCell><TableCell>{when(item.assignedAt)}</TableCell><TableCell>{when(item.lastActionAt)}</TableCell><TableCell>{display(item.waitingSeconds,'mean')}<Typography variant="caption" display="block">截至 {when(item.waitingAsOf)}</Typography></TableCell><TableCell>{item.parent&&<Button onClick={()=>navigate(`/ticket/${item.parent.id}`)}>父单 {item.parent.sn}</Button>}{item.children.map((c:any)=><Button key={c.id} onClick={()=>navigate(`/ticket/${c.id}`)}>子单 {c.sn}</Button>)}</TableCell><TableCell><Button onClick={()=>navigate(`/ticket/${item.id}`)}>查看工单</Button><Button onClick={async()=>{try{setTimeline(await execute('timeline',{ticketId:item.id}));}catch(e:any){setError(e.message);}}}>流转时间线</Button></TableCell></TableRow>)}</TableBody></Table></Box><Stack direction="row"><Button disabled={busy||detail.page<=1} onClick={()=>details(detailConfig,detail.page-1)}>上一页</Button><Typography>{detail.page}</Typography><Button disabled={busy||detail.page*20>=detail.total} onClick={()=>details(detailConfig,detail.page+1)}>下一页</Button></Stack></Stack></Paper>}
    <Dialog open={!!timeline} onClose={()=>setTimeline(null)} maxWidth="lg" fullWidth><DialogTitle>流转时间线 · {timeline?.ticket.sn}</DialogTitle><DialogContent dividers><Stack spacing={2}>{timeline&&<TimelineSummary metrics={timeline.metrics}/> }{timeline?.visits.map((v:any)=><Paper variant="outlined" sx={{p:1.5,...stageStyle(timeline.metrics,v.category)}} key={v.id}><Typography><StageFlag metrics={timeline.metrics} category={v.category}/>{v.nodeName} · {v.categoryName} · 第 {v.ordinal} 次</Typography><Typography variant="body2">{when(v.enteredAt)} → {v.leftAt?when(v.leftAt):'处理中'}{v.quality==='recorded'?'':' · '+(quality[v.quality]||'记录待核实')}</Typography>{v.timing&&<Typography variant="caption">原始跨度 {display(v.timing.rawSeconds,'mean')}，有效耗时 {display(v.timing.effectiveSeconds,'mean')}，挂起 {display(v.timing.heldSeconds,'mean')}；截至 {when(v.timing.calculatedAt)}</Typography>}{timeline.holds.filter((h:any)=>h.visitId===v.id).map((h:any,i:number)=><Alert key={i} severity="warning">挂起：{h.reason}，{when(h.startedAt)} → {h.endedAt?when(h.endedAt):'尚未恢复'}；{h.note}</Alert>)}</Paper>)}<Typography variant="subtitle1">转交、驳回及操作记录</Typography>{timeline?.history.map((h:any,i:number)=><Typography key={i} variant="body2">{when(h.createdAt)} · {h.nodeName} · {h.actionName||h.actionType} · {h.processor} · {h.comment}</Typography>)}</Stack></DialogContent><DialogActions><Button onClick={()=>setTimeline(null)}>关闭</Button></DialogActions></Dialog>
    <Dialog open={saveOpen} onClose={()=>!busy&&setSaveOpen(false)} fullWidth maxWidth="sm"><DialogTitle>保存报表</DialogTitle><DialogContent dividers><Stack spacing={2}>{error&&<Alert severity="error">{error}</Alert>}<TextField label="报表名称" value={name} onChange={e=>setName(e.target.value)} /><TextField select label="保存范围" value={visibility} onChange={e=>setVisibility(e.target.value)}><MenuItem value="personal">个人报表</MenuItem><MenuItem value="team">团队共享</MenuItem>{meta?.canManageReports&&<MenuItem value="management">管理看板</MenuItem>}</TextField>{visibility==='team'&&<TextField select label="共享部门" value={team} onChange={e=>setTeam(e.target.value)}>{meta?.teams.map((d:any)=><MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}</TextField>}<Alert severity="info">保存的是筛选与图表配置。每位查看者按自身权限重新计算数据，共享不扩大工单访问范围。</Alert></Stack></DialogContent><DialogActions><Button disabled={busy} onClick={()=>setSaveOpen(false)}>取消</Button><Button disabled={busy||!name.trim()} onClick={()=>save()}>保存配置</Button>{saved&&<Button disabled={busy||!name.trim()} onClick={()=>save(true)}>另存一份</Button>}</DialogActions></Dialog>
    <Dialog open={planOpen} onClose={()=>!busy&&setPlanOpen(false)} fullWidth maxWidth="sm"><DialogTitle>计划改进</DialogTitle><DialogContent dividers><Stack spacing={2}>{error&&<Alert severity="error">{error}</Alert>}{[['name','事项名称'],['problem','问题描述'],['target','改进目标']].map(([k,label])=><TextField key={k} label={label} value={plan[k]} onChange={e=>setPlan((p:any)=>({...p,[k]:e.target.value}))} multiline={k!=='name'} />)}<RemoteUserPicker label="负责人（默认本人）" ids={plan.ownerId?[plan.ownerId]:[]} onChange={ids=>setPlan((p:any)=>({...p,ownerId:ids[0]||''}))} /><TextField type="date" label="截止日期" InputLabelProps={{shrink:true}} value={plan.deadline} onChange={e=>setPlan((p:any)=>({...p,deadline:e.target.value}))} /><Alert severity="info">负责人需具备服务分析与持续改进权限。使用当前已展示报表的口径及真实数据冻结基线。后续检查只调整日期，分别比较实际耗时与服务目标变化。</Alert></Stack></DialogContent><DialogActions><Button disabled={busy} onClick={()=>setPlanOpen(false)}>取消</Button><Button disabled={busy||!plan.name||!plan.problem||!plan.target} onClick={createPlan}>建立基线</Button></DialogActions></Dialog>
    </>}
  </Stack>;
}
