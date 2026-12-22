import {downloadFile} from '../../utils/downloadFile';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Paper, Stack, Table, TableBody, TableCell, TableHead, TablePagination, TableRow, TextField, Typography } from '@mui/material';
import apiClient from '../../services/api';

export function timingRanges(now = new Date()) {
  const today = now.toLocaleDateString('sv-SE', {timeZone:'Asia/Shanghai'});
  const [year,month,day] = today.split('-').map(Number);
  const date = (d:number, offset=0) => new Date(Date.UTC(year,month-1+offset,d)).toISOString().slice(0,10);
  const monday = day - (new Date(today).getUTCDay()+6)%7;
  return {
    '今天': {start:today,end:today},
    '昨天': {start:date(day-1),end:date(day-1)},
    '近 7 天': {start:date(day-6),end:today},
    '近 30 天': {start:date(day-29),end:today},
    '本周': {start:date(monday),end:today},
    '上周': {start:date(monday-7),end:date(monday-1)},
    '本月': {start:date(1),end:today},
    '上月': {start:date(1,-1),end:date(0)}
  };
}

export default function TimingReport() {
  const [preset,setPreset]=useState('');
  const applyPreset=(key:keyof ReturnType<typeof timingRanges>)=>{
    const next=timingRanges()[key];
    setPreset(key);setStart(next.start);setEnd(next.end);
    setPage(0);setRange(null);setFilters(next);
  };
  const [start, setStart] = useState(''), [end, setEnd] = useState(''), [page, setPage] = useState(0);
  const [items, setItems] = useState<any[]>([]), [total, setTotal] = useState(0), [error, setError] = useState('');
  const [filters, setFilters] = useState({ start: '', end: '' });
  const [range,setRange]=useState<{start:string;end:string;canExport:boolean}|null>(null);
  const [exporting,setExporting]=useState(false);
  const sequence=useRef(0);
  const changed=start!==filters.start||end!==filters.end;
  const download=async()=>{
    if(!range?.canExport||changed)return;
    setExporting(true);setError('');
    try{
      const {data}=await apiClient.get('/api/v1.0/manage/timing/report',{params:{start:range.start,end:range.end,format:'csv'},responseType:'blob'});
      if(!data.type.startsWith('text/csv'))throw Error(JSON.parse(await data.text()).msg||'导出失败');
      downloadFile(data,`计时日报_${range.start}_${range.end}.csv`);
    }catch(err:any){setError(err.message);}finally{setExporting(false);}
  };
  const load = useCallback(async () => {
    const id=++sequence.current;
    setRange(null);
    try { const response = await apiClient.get('/api/v1.0/manage/timing/report', { params: { start: filters.start || undefined, end: filters.end || undefined, page: page+1 } });
      if(id!==sequence.current)return;
      if (response.data.code !== 0) throw Error(response.data.msg);
      const {start,end,canExport}=response.data.data;
      setRange({start,end,canExport});
      setItems(response.data.data.items); setTotal(response.data.data.total); setError('');
    } catch (err: any) { if(id!==sequence.current)return; setError(err.message); setItems([]); setTotal(0); }
  }, [filters, page]);
  useEffect(() => { load(); }, [load]);
  const hours = (value: number) => (value / 3600).toFixed(2);
  return <Paper sx={{ p: 3 }}><Stack spacing={2}>
    <Typography variant="h5">计时日报</Typography>
    <Alert severity="info">这是按天、工作流版本和节点汇总的计时数据。制定计划（P）时，关注未离开、重复进入和服务耗时，定位积压环节。检查效果（C）时，对比改进前后同一节点的变化。整单达标率和 P90 请在「服务分析」查看。</Alert>
    <details><summary style={{cursor:'pointer'}}>统计口径与 BI 接口</summary><Typography variant="body2">按北京时间分日，由 Celery 定期生成。时长单位：小时。并行节点时长存在重叠，不可相加作为整单耗时。“当日耗时”按当天实际区间计算，“平均处理耗时”按当天离开的节点完整区间计算。申请有效填写时间为估算值，按该阶段提交日归集。未离开为每日截点存量，不能跨日累加。</Typography>
    <Typography variant="caption">GET /api/v1.0/manage/timing/report 支持 start、end、workflow_id、category、page。format=csv 导出全部匹配行，须同时具备计时日报和工单报表导出权限。</Typography></details>
    <Stack direction="row" flexWrap="wrap" gap={1} alignItems="center">
      <Typography variant="body2" color="text.secondary">快捷日期</Typography>
      {(Object.keys(timingRanges()) as Array<keyof ReturnType<typeof timingRanges>>).map(key=>
        <Button key={key} size="small" variant={preset===key?'contained':'outlined'} aria-pressed={preset===key}
          onClick={()=>applyPreset(key)}>{key}</Button>)}
    </Stack>
    <Stack direction="row" flexWrap="wrap" gap={1} alignItems="center"><TextField label="开始日期" type="date" size="small" InputLabelProps={{ shrink: true }} value={start} onChange={event => {setPreset('');setStart(event.target.value);}} /><TextField label="结束日期" type="date" size="small" InputLabelProps={{ shrink: true }} value={end} onChange={event => {setPreset('');setEnd(event.target.value);}} /><Button onClick={() => { setPage(0); setFilters({ start, end }); }}>查询</Button><Button onClick={load}>刷新</Button>
      {range?.canExport&&<Button variant="contained" disabled={changed||exporting||!total} onClick={download}>{exporting?'导出中':'导出 CSV'}</Button>}
      <Typography variant="caption">{changed?'日期已修改，请先查询':range&&`${range.start} 至 ${range.end} · 共 ${total} 条`}</Typography>
    </Stack>
    {error && <Alert severity="error">{error}</Alert>}
    <div style={{ overflowX: 'auto' }}><Table size="small"><TableHead><TableRow>{['日期', '工作流', '节点', '分类', '服务方案', '进入／离开', '重复进入', '未离开', '当日原始耗时', '当日挂起时长', '当日有效停留', '当日服务耗时', '有效填写（估算）', '平均处理服务耗时', '记录质量', '离开原因', '更新于'].map(name => <TableCell key={name}>{name}</TableCell>)}</TableRow></TableHead><TableBody>
      {items.map(item => <TableRow key={item.id}><TableCell>{item.day}</TableCell><TableCell title={`版本：${item.dimensions.versionId}`}>{item.dimensions.workflowName}</TableCell><TableCell>{item.dimensions.nodeName}</TableCell><TableCell>{item.dimensions.categoryName}</TableCell><TableCell>{item.dimensions.policyCode} v{item.dimensions.policyRevision}</TableCell><TableCell>{item.entered} / {item.departed}</TableCell><TableCell>{item.repeated}</TableCell><TableCell>{item.backlog}</TableCell><TableCell>{hours(item.rawSeconds)}</TableCell><TableCell>{hours(item.heldSeconds || 0)}</TableCell><TableCell>{hours(item.effectiveSeconds ?? item.rawSeconds)}</TableCell><TableCell>{hours(item.serviceSeconds)}</TableCell><TableCell>{item.dimensions.nodeType === 'start' ? hours(item.activeFillSeconds || 0) : '—'}</TableCell><TableCell>{item.departed ? hours(item.completedServiceSeconds/item.departed) : '—'}</TableCell><TableCell>{({ recorded: '实测', estimated: '估算', incomplete: '不完整', observed: '起点未采集' } as Record<string, string>)[item.dimensions.quality] || item.dimensions.quality}</TableCell><TableCell>{({ ongoing: '统计中', finished: '正常办结', agree: '同意', accept: '同意', reject: '驳回', force_closed: '强制关闭', closed: '手动关闭', deleted: '删除', withdraw: '撤回', submit: '提交', transition: '流转' } as Record<string, string>)[item.dimensions.exitReason] || item.dimensions.exitReason}</TableCell><TableCell>{item.calculatedAt?.replace('T', ' ').slice(0, 19)}</TableCell></TableRow>)}
      {!items.length && <TableRow><TableCell colSpan={17}>暂无汇总数据；请在“服务目录 → 统计任务”查看调度状态。</TableCell></TableRow>}
    </TableBody></Table></div>
    <TablePagination component="div" count={total} page={page} rowsPerPage={100} rowsPerPageOptions={[100]} onPageChange={(_, next) => setPage(next)} labelDisplayedRows={({ from, to, count }) => `${from}–${to}，共 ${count} 条`} />
  </Stack></Paper>;
}
