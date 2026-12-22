import {Alert, AlertTitle, Box, Chip, LinearProgress, Typography} from '@mui/material';

type Metric = {
  scope: string;
  category: string;
  name: string;
  state: string;
  consumedSeconds: number;
  targetSeconds: number;
};
export const quality: Record<string,string> = {estimated:'估算', observed:'观察记录', incomplete:'记录不全'};
const labels: Record<string,string> = {
  met:'达标', overdue:'已超时', risk:'即将超时', held:'已挂起', on_track:'正常',
  data_incomplete:'数据不全', unanswered:'未响应', abnormal:'异常结束', calendar_unavailable:'日历不可用'
};
const delta = (m: Metric) => m.consumedSeconds - m.targetSeconds;
function duration(seconds: number) {
  const n = Math.ceil(Math.abs(seconds));
  return [Math.floor(n/3600)+'小时', Math.floor(n%3600/60)+'分钟', n%60+'秒']
    .filter(s=>!s.startsWith('0')).join('') || '0秒';
}
function tone(m: Metric) {
  if (m.state==='overdue') return 'error';
  if (m.state==='met') return 'success';
  if (['held','on_track'].includes(m.state)) return 'info';
  return 'warning';
}
function status(m: Metric) {
  if (m.state==='overdue') return '超时 '+duration(delta(m));
  if (m.state==='risk') return '预警 · 剩余 '+duration(delta(m));
  return labels[m.state] || '待核实';
}
type StageProps = {metrics: Metric[]; category: string};
function flagged(metrics: Metric[], category: string) {
  return metrics.find(m=>category && m.scope==='stage' && m.category===category && ['risk','overdue'].includes(m.state));
}
export function stageStyle(metrics: Metric[], category: string) {
  const m = flagged(metrics, category);
  return m ? {borderLeft:4, borderLeftColor:tone(m)+'.main'} : {};
}
export function StageFlag({metrics,category}: StageProps) {
  const m = flagged(metrics,category);
  return m ? <Chip size="small" sx={{mr:1}} color={tone(m)} label={'阶段'+status(m)}/> : null;
}

export function TimelineSummary({metrics}: {metrics: Metric[]}) {
  const overall = metrics.find(m=>m.scope==='overall');
  const issues = metrics.filter(m=>m!==overall && ['error','warning'].includes(tone(m)))
    .sort((a,b)=>Number(b.state==='overdue')-Number(a.state==='overdue') || delta(b)-delta(a));
  const rows = [...issues,...metrics.filter(m=>!issues.includes(m))];
  const severity = ['error','warning','info','success'].find(c=>metrics.some(m=>tone(m)===c));
  return <Box>
    <Alert severity={severity==='error'?'error':severity==='warning'?'warning':severity==='success'?'success':'info'}>
      <AlertTitle sx={{fontWeight:700}}>{overall?'整单'+status(overall):'暂无整单评估'}</AlertTitle>
      {issues.map(m=>m.name+' '+status(m)).join('　｜　')}
      {issues.some(m=>m.scope==='stage') && <Typography variant="body2">阶段和整单分别计时，阶段超时不可直接相加。</Typography>}
    </Alert>
    {rows.map(m=>{
      const percent = m.targetSeconds>0 && m.consumedSeconds!=null ? m.consumedSeconds/m.targetSeconds*100 : null;
      return <Box key={m.scope+m.category} sx={{display:'grid',alignItems:'center',gap:1,py:1,
        gridTemplateColumns:{xs:'1fr auto',sm:'1fr 2fr 1.5fr 1fr'},borderBottom:1,borderColor:'divider'}}>
        <Typography variant="body2" fontWeight={600}>{m.name}</Typography>
        <Box sx={{display:'flex',alignItems:'center',gap:1}}>
          {percent!==null && <><LinearProgress variant="determinate" color={tone(m)} value={Math.min(100,percent)}
            aria-label={m.name+'目标用量'} sx={{flex:1,height:8,borderRadius:1}}/>
            <Typography variant="caption">{Math.round(percent)}%</Typography></>}
        </Box>
        <Typography variant="body2">已用 {m.consumedSeconds==null?'—':duration(m.consumedSeconds)} / 目标 {duration(m.targetSeconds)}</Typography>
        <Chip size="small" variant={m.state==='overdue'?'filled':'outlined'} color={tone(m)} sx={{justifySelf:'end'}} label={status(m)}/>
      </Box>;
    })}
    <Typography sx={{mt:2}} fontWeight={600}>节点明细</Typography>
  </Box>;
}
