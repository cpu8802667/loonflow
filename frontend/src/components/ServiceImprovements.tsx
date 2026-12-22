import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useNavigate, useSearchParams } from 'react-router-dom';
import apiClient from '../services/api';
const labels:Record<string,string>={plan:'计划阶段',do:'执行阶段',check:'检查阶段',act:'改进完成'};
const when=(v:string)=>new Date(v).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
const value=(v:any,k:string)=>v==null?'暂无数据':['mean','p90','median'].includes(k)?`${(v/3600).toFixed(2)} 小时`:['rate','reworkRate'].includes(k)?`${v.toFixed(1)}%`:String(v);
function change(a:number,b:number,k:string){
  if(a==null||b==null)return '—';
  const d=b-a;
  const pct=['rate','reworkRate'].includes(k);
  const neutral=['count','timedSamples','incomplete'].includes(k);
  return <Typography variant="body2" fontWeight={600} color={neutral||!d?'text.secondary':(k==='rate'?d>0:d<0)?'success.dark':'error.dark'}>
    {d>0?'+':''}{pct?d.toFixed(2)+' 个百分点':value(d,k)}
  </Typography>;
}
type Props={focusId?:string;onFocus?:(id:string)=>void;onAnalyze?:(config?:any)=>void};
export default function ServiceImprovements({focusId,onFocus,onAnalyze}:Props){
  const initialId=useRef(focusId);
  const anchor=useRef<HTMLDivElement>(null);
  const [params,setParams]=useSearchParams();
  const action=params.get('action')||'';
  const shortcuts:Record<string,{name:string;states:string[]}>={
    do:{name:'记录措施',states:['plan','do','check']},
    check:{name:'检查效果',states:['do','check']},
    act:{name:'改进固化',states:['check']}
  };
  const shortcut=Object.prototype.hasOwnProperty.call(shortcuts,action)?shortcuts[action]:null;
  const [phase,setPhase]=useState('');
  const matches=(item:any)=>shortcut?shortcut.states.includes(item.state)&&(action!=='act'||!!item.checkResult?.result):!phase||item.state===phase;
  const choosePhase=(next:string)=>{
    setPhase(next);
    if(shortcut){const query=new URLSearchParams(params);query.delete('action');setParams(query,{replace:true});}
  };
  const stages=Object.keys(labels);
  const [items,setItems]=useState<any[]>([]),[selected,setSelected]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[operation,setOperation]=useState(''),[note,setNote]=useState(''),[start,setStart]=useState(''),[end,setEnd]=useState(''),[decision,setDecision]=useState('continue'),[reference,setReference]=useState('');
  const navigate=useNavigate();
  const load=async()=>{setBusy(true);try{const res=await apiClient.get('/api/v1.0/tickets/analysis/improvements');if(res.data.code!==0)throw Error(res.data.msg);setItems(res.data.data.items);setSelected((old:any)=>res.data.data.items.find((i:any)=>i.id===(old?.id||initialId.current))||null);setError('');}catch(e:any){setError(e.message);}finally{setBusy(false);}};
  useEffect(()=>{load();},[]);
  useEffect(()=>{if(selected)anchor.current?.scrollIntoView?.({behavior:'smooth',block:'start'});},[selected]);
  const save=async()=>{setBusy(true);setError('');try{const res=await apiClient.post('/api/v1.0/tickets/analysis/improvements',{id:selected.id,revision:selected.revision,operation,note,start,end,decision,reference});if(res.data.code!==0)throw Error(res.data.msg);setSelected(res.data.data);setItems(old=>old.map(i=>i.id===res.data.data.id?res.data.data:i));setOperation('');}catch(e:any){setError(e.message);}finally{setBusy(false);}};
  const begin=(op:string)=>{setOperation(op);setDecision('continue');setStart('');setEnd('');setNote('');setReference('');setError('');};
  const after=selected?.checkResult?.result;
  return <Stack spacing={2}><Paper variant="outlined" sx={{p:3}}><Stack spacing={2}><Stack direction="row" gap={2}><Typography variant="h5" sx={{flex:1}}>改进事项</Typography><Button onClick={()=>onAnalyze?onAnalyze():navigate('/service/analysis')}>返回分析</Button><Button disabled={busy} onClick={load}>刷新事项</Button></Stack>
    {shortcut&&<Alert severity="info">当前仅显示可「{shortcut.name}」的事项，点击对应行的「{shortcut.name}」即可办理。选择下方阶段可切换列表。</Alert>}
    <Stack direction="row" gap={1} flexWrap="wrap">{['',...stages].map(k=>
      <Button key={k} variant={!shortcut&&phase===k?'contained':'outlined'} onClick={()=>choosePhase(k)}>{labels[k]||'全部事项'} · {items.filter(i=>!k||i.state===k).length}</Button>)}</Stack>
    {busy&&<LinearProgress/>}{error&&<Alert severity="error">{error}</Alert>}
    <Box sx={{overflowX:'auto'}}><Table size="small"><TableHead><TableRow>{['改进事项','阶段','负责人','截止日期','目标','操作'].map(v=><TableCell key={v}>{v}</TableCell>)}</TableRow></TableHead><TableBody>{items.filter(matches).map(row=><TableRow selected={selected?.id===row.id} key={row.id}><TableCell>{row.name}</TableCell><TableCell><Chip label={labels[row.state]} /></TableCell><TableCell>{row.ownerName||row.ownerId}</TableCell><TableCell>{row.deadline}</TableCell><TableCell>{row.target}</TableCell><TableCell><Button onClick={()=>{setSelected(row);onFocus?.(row.id);anchor.current?.scrollIntoView?.({behavior:"smooth"});}}>查看事项</Button>{shortcut&&<Button variant="contained" size="small" disabled={busy} onClick={()=>{setSelected(row);onFocus?.(row.id);begin(action);}}>{shortcut.name}</Button>}</TableCell></TableRow>)}{!items.some(matches)&&<TableRow><TableCell colSpan={6}>{shortcut?`暂无可「${shortcut.name}」的事项，请查看全部事项或先完成上一步。`:phase?"此阶段暂无事项":"暂无改进事项，请先在服务分析中建立基线。"}</TableCell></TableRow>}</TableBody></Table></Box>
  </Stack></Paper>
  {selected&&<Paper ref={anchor} variant="outlined" sx={{p:3,scrollMarginTop:80}}><Stack spacing={2}><Typography variant="h6">{selected.name} · {labels[selected.state]}</Typography><Box sx={{display:'grid',gridTemplateColumns:{xs:'1fr 1fr',md:'repeat(4,1fr)'},gap:1}}>
      {['P · 制定计划','D · 执行措施','C · 检查效果','A · 固化改进'].map((text,i)=>{
        const current=stages.indexOf(selected.state);
        return <Box key={text} sx={{borderTop:3,p:1.5,borderColor:i<current||current===3?'success.main':i===current?'primary.main':'divider',bgcolor:i===current?'#eff6ff':'#f7f9fc'}}>
        <Typography fontWeight={600}>{text}</Typography><Typography variant="caption">{i<current||current===3?'已完成':i===current?'进行中':'未开始'}</Typography></Box>;
      })}
    </Box>
    <Typography variant="body2">负责人 {selected.ownerName||selected.ownerId}　截止 {selected.deadline}</Typography>
    <Typography>问题：{selected.problem}</Typography><Typography>目标：{selected.target}</Typography><Typography variant="body2">基线周期：{selected.config.start} 至 {selected.config.end}；检查只允许调整周期，其他口径保持不变。</Typography>
    {after?.config&&<Typography variant="body2">检查周期 {after.config.start} 至 {after.config.end}</Typography>}
        <Stack direction="row" gap={1} flexWrap="wrap">{selected.state!=='act'&&<Button variant="contained" disabled={busy} onClick={()=>begin('do')}>记录措施</Button>}{['do','check'].includes(selected.state)&&<Button disabled={busy} onClick={()=>begin('check')}>检查效果</Button>}{selected.state==='check'&&<Button disabled={busy} onClick={()=>begin('act')}>改进固化</Button>} {onAnalyze&&<Button onClick={()=>onAnalyze(after?.config?{...after.config,comparison:'custom',compareStart:selected.config.start,compareEnd:selected.config.end}:selected.config)}>按原口径重新分析</Button>}</Stack>
    <Typography variant="subtitle1" fontWeight={650}>效果对比</Typography>
    {selected.checkResult?.commitmentsChanged&&<Alert severity="warning">基线与检查期的服务目标、目录版本或样本服务构成发生变化。需分别检查实际耗时是否下降，不能只以达标率提升宣布成功。</Alert>}
    <Box sx={{overflowX:"auto"}}><Table size="small"><TableHead><TableRow><TableCell>指标</TableCell><TableCell>基线</TableCell><TableCell>检查期</TableCell><TableCell>变化量</TableCell></TableRow></TableHead><TableBody>{Object.entries({count:'工单样本',timedSamples:'可用耗时样本',incomplete:'数据不完整',rate:'达标率',mean:'平均耗时',median:'中位数',p90:'P90',reworkRate:'返工率'}).map(([key,label])=><TableRow key={key}><TableCell>{label}</TableCell><TableCell>{value(selected.baseline.summary[key],key)}</TableCell><TableCell>{value(after?.summary?.[key],key)}</TableCell><TableCell>{change(selected.baseline.summary[key],after?.summary?.[key],key)}</TableCell></TableRow>)}</TableBody></Table></Box>
    <Alert severity="info">基线采集时在途积压：{selected.baseline.backlogSnapshot?.available?selected.baseline.backlogSnapshot.count:'未采集'} 单（{selected.baseline.backlogSnapshot?.asOf?when(selected.baseline.backlogSnapshot.asOf):'—'}）；检查采集时：{after?.backlogSnapshot?.available?after.backlogSnapshot.count:'未采集'} 单（{after?.backlogSnapshot?.asOf?when(after.backlogSnapshot.asOf):'—'}）。这是采集当时的实际快照，不是历史周期回放。</Alert>
    <Typography variant="caption">P90来自明细，检查样本不同仍需考虑工单复杂程度和多人协作。</Typography>

    <Typography variant="subtitle1">过程记录</Typography>{selected.events.map((event:any,index:number)=><Paper variant="outlined" key={index} sx={{p:1.5,borderLeft:3,borderLeftColor:"primary.light"}}><Typography variant="caption">{when(event.createdAt)} · {event.operation==='act'?'改进决策':labels[event.operation]} · {event.actorName||event.actorId}</Typography><Typography sx={{whiteSpace:'pre-wrap'}}>{event.note}</Typography>{event.evidence?.reference&&<Typography variant="body2">固化引用：{event.evidence.reference}</Typography>}{event.evidence?.decision&&<Typography variant="body2">结论：{({adopt:'固化措施',continue:'继续观察',ineffective:'无效重做'} as any)[event.evidence.decision]}</Typography>}</Paper>)}
  </Stack></Paper>}
  <Dialog open={!!operation} onClose={()=>!busy&&setOperation('')} maxWidth="sm" fullWidth><DialogTitle>{selected?.name} · {({do:'执行措施',check:'效果检查',act:'固化改进'} as any)[operation]}</DialogTitle><DialogContent dividers><Stack spacing={2}>{error&&<Alert severity="error">{error}</Alert>}<TextField label="措施或结论说明" multiline minRows={4} value={note} onChange={e=>setNote(e.target.value)} inputProps={{maxLength:10000}} />{operation==='check'&&<><TextField type="date" label="检查开始日期" InputLabelProps={{shrink:true}} value={start} onChange={e=>setStart(e.target.value)} /><TextField type="date" label="检查结束日期" InputLabelProps={{shrink:true}} value={end} onChange={e=>setEnd(e.target.value)} /><Alert severity="info">检查期必须晚于基线期且不重叠。系统将按冻结的筛选口径重新计算，并保留本次证据快照。</Alert></>}{operation==='act'&&<><TextField select label="检查结论" value={decision} onChange={e=>setDecision(e.target.value)}><MenuItem value="adopt">有效，固化措施</MenuItem><MenuItem value="continue">继续观察</MenuItem><MenuItem value="ineffective">无效，重新计划</MenuItem></TextField><TextField label="流程／服务标准版本或制度引用" value={reference} onChange={e=>setReference(e.target.value)} helperText="固化只记录已实施的措施引用，不会自动修改工作流或放宽SLA。" /></>}</Stack></DialogContent><DialogActions><Button disabled={busy} onClick={()=>setOperation('')}>取消</Button><Button disabled={busy||!note.trim()||(operation==='check'&&(!start||!end))} onClick={save}>保存记录</Button></DialogActions></Dialog>
  </Stack>;
}
