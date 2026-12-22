import {useState} from 'react';
import {Box, Button, Paper, Stack, Typography} from '@mui/material';
import {useSelector} from 'react-redux';
import {Link} from 'react-router-dom';
import {hasMenuPermission} from '../utils/menuPermission';

const steps = [
  {letter:'P', title:'制定计划', color:'#155bb3', question:'哪里慢，要改善多少？',
    actions:['进入「服务分析」，选择正常办结、办结时间和基线周期，点击「开始分析」。',
      '从服务目录下钻到业务阶段，点击超时数量，打开工单流转时间线核实等待环节。',
      '点击「创建改进」，填写问题、目标、负责人和期限，再点击「建立基线」保存本期数据。'],
    example:'虚机交付有 6 单，4 单达标。查看验证超时工单后，计划把整单 P90 从 18.5 小时降到 12 小时以内。'},
  {letter:'D', title:'执行措施', color:'#007568', question:'谁在什么时候做了什么？',
    actions:['进入「持续改进」，找到计划，点击「查看事项」。',
      '落实措施后点击「记录措施」，写明执行人、实施日期、调整内容及影响范围。',
      '点击「保存记录」。后续有新措施时继续记录，方便复查时还原变化。'],
    example:'将验收人确认提前到交付前，交付后发送验证提醒。记录启用日期，作为选择检查周期的依据。'},
  {letter:'C', title:'检查效果', color:'#925100', question:'交付真的变快了吗？',
    actions:['打开已执行的事项，点击「检查效果」。检查期需晚于基线期，两个周期不能重叠。',
      '填写检查说明并保存。系统沿用基线的筛选条件，比较达标率、P90、返工率和采集时的积压。',
      '点击「按原口径重新分析」查看当前数据。对照样本量和服务标准变化，区分耗时缩短与目标放宽。'],
    example:'检查期 6 单全部达标，整单 P90 降到 10.25 小时。两期各只有 6 单，还需要跟踪更多工单。'},
  {letter:'A', title:'固化改进', color:'#6943a5', question:'哪些措施保留，哪些需要再试？',
    actions:['在检查阶段点击「改进固化」，填写决策依据。',
      '选择「有效，固化措施」时填写已落地的流程版本或制度引用。保存决策不会自动修改工作流或 SLA 标准。',
      '证据不足选「继续观察」回到执行阶段，措施无效选「无效，重新计划」回到计划阶段。固化后继续监测下一周期。'],
    example:'将验收提醒纳入交付规范，记录规范版本。下月复查验证等待时间，若再次上升就启动新一轮分析。'}
];

export default function ImprovementGuide(){
  const user=useSelector((state:any)=>state.auth.user);
  const [index,select]=useState(0);
  const step=steps[index];
  const links=['/service/analysis','/service/improvements?action=do','/service/improvements?action=check','/service/improvements?action=act'];
  const targets=['进入服务分析','记录措施','检查效果','固化改进'];
  const canImprove=hasMenuPermission(user,'sla_improvement');
  return <Paper variant="outlined" sx={{p:{xs:2,md:4},maxWidth:1180,mx:'auto'}}>
    <Typography variant="h5" component="h1" fontWeight={650}>PDCA 改进指南</Typography>
    <Typography color="text.secondary" sx={{mt:1}}>从一张超时工单开始，找出等待环节，再用下一周期的数据检验措施。悬停或聚焦阶段可预览步骤，点击进入对应功能。无操作权限时仅查看说明。</Typography>
    <Box sx={{display:'grid',gridTemplateColumns:{xs:'1fr',md:'minmax(320px, 2fr) 3fr'},alignItems:'center',gap:3,my:3}}>
      <Box role="group" aria-label="PDCA 循环" sx={{position:'relative',width:'100%',maxWidth:430,aspectRatio:'1',mx:'auto'}}>
        <svg viewBox="0 0 400 400" width="100%" aria-hidden="true">
          {steps.map((s,i)=><path key={s.letter} transform={`rotate(${90*i} 200 200)`}
            d="M 80 74 A 174 174 0 0 1 310 65 L 325 49 L 319 108 L 261 114 L 276 98 A 127 127 0 0 0 112 108 Z"
            fill={s.color} opacity={index===i?1:0.24}/>)}
          <text x="200" y="192" textAnchor="middle" fill={step.color} fontSize="30" fontWeight="700">PDCA</text>
          <text x="200" y="220" textAnchor="middle" fontSize="16" fill="#526178">持续改进</text>
        </svg>
        {steps.map((s,i)=><Button key={s.letter} onMouseEnter={()=>select(i)} onFocus={()=>select(i)}
          {...(i===0||canImprove?{component:Link,to:links[i],title:targets[i]}:{onClick:()=>select(i),title:'仅查看步骤'})}
          sx={{position:'absolute',left:['50%','86%','50%','14%'][i],top:['14%','50%','86%','50%'][i],
            transform:'translate(-50%,-50%)',flexDirection:'column',p:1,minWidth:78,borderRadius:3,
            bgcolor:index===i?s.color:'background.paper',color:index===i?'white':s.color,
            boxShadow:2,'&:hover':{bgcolor:s.color,color:'white'}}}>
          <strong style={{fontSize:20}}>{s.letter}</strong>{s.title}
        </Button>)}
      </Box>
      <Stack spacing={2} aria-live="polite">
        <Typography fontWeight={650} color={step.color}>{step.letter} · {step.title}</Typography>
        <Typography variant="h6" component="h2">{step.question}</Typography>
        {step.actions.map((action,i)=><Stack direction="row" spacing={1.5} key={action}>
          <Typography fontWeight={700} color={step.color}>{i+1}</Typography><Typography>{action}</Typography>
        </Stack>)}
        <Box sx={{p:2,bgcolor:'#f5f8fc',borderRadius:2,borderLeft:3,borderColor:step.color}}>
          <Typography variant="subtitle2" gutterBottom>演示案例 · 缩短虚机验证等待</Typography>
          <Typography variant="body2">{step.example}</Typography>
        </Box>
        <Stack direction="row" flexWrap="wrap" gap={1}>
          {(!index||canImprove)&&<Button variant="contained" component={Link} to={links[index]}>{targets[index]}</Button>}
          <Button onClick={()=>select((index+1)%4)}>{['下一步 · 执行措施','下一步 · 检查效果','下一步 · 固化改进','返回计划 · 新一轮'][index]} →</Button>
        </Stack>
        {!canImprove&&<Typography variant="body2" color="text.secondary">创建和跟进事项需要「持续改进」权限。你仍可查看指南和分析报表。</Typography>}
      </Stack>
    </Box>
    <Box sx={{borderTop:1,borderColor:'divider',pt:2}}>
      <Typography variant="subtitle2">分析结果为空？</Typography>
      <Typography variant="body2" color="text.secondary">先检查日期和办结状态，再确认工单提交时已有匹配的服务标准，并检查统计任务的最近运行结果。</Typography>
      {hasMenuPermission(user,'setting_sla')&&<Button component={Link} to="/service/catalog">服务标准</Button>}
      {hasMenuPermission(user,'setting_statistics')&&<Button component={Link} to="/service/timing">统计任务</Button>}
    </Box>
  </Paper>;
}
