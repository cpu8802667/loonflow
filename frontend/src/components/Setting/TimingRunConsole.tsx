import { Box, Chip, Stack, Typography } from '@mui/material';

const stateLabels: Record<string, string> = { idle: '未运行', queued: '排队中', running: '运行中', success: '成功', failed: '失败' };
const colors: Record<string, string> = { INFO: '#a5b4c4', SUCCESS: '#7ee787', ERROR: '#ff7b72', WARN: '#e3b341' };
function timestamp(value?: string | null) {
  if (!value) return '时间未记录';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '时间未记录';
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(parsed);
}

export default function TimingRunConsole({ job }: { job: any }) {
  const result = job.result || {};
  const detailed = Array.isArray(result.logs) && !!result.taskId && result.taskId === job.taskId;
  const state = job.state || 'idle';
  const legacySuccess = !detailed && state === 'success' && result.visits !== undefined;
  const logs: { at?: string; level: string; message: string }[] = detailed ? result.logs : state === 'idle' ? [] : [
    { at: job.finishedAt || job.startedAt, level: state === 'failed' ? 'ERROR' : 'INFO', message: job.error || (['queued', 'running'].includes(state) ? '当前任务等待更新运行日志。' : '旧任务未保存分阶段日志，仅能显示已保存的运行状态和汇总结果。') }
  ];
  const counters = detailed ? [
    `采集 ${result.collected ?? 0} 条节点计时明细`,
    `明细成功 ${result.succeeded ?? 0} 条 / 失败 ${result.failed ?? 0} 条 / 待处理 ${result.pending ?? 0} 条`,
    `日报成功 ${result.daysCompleted ?? 0} 天 / 失败 ${result.daysFailed ?? 0} 天，生成 ${result.dailyRows ?? 0} 条汇总行`
  ] : legacySuccess ? [`处理节点明细 ${result.visits} 条，覆盖 ${result.days ?? 0} 天，生成 ${result.dailyRows ?? 0} 条汇总行`, '旧记录未保存独立成功／失败计数。'] : [];
  return <Box component="section" aria-label="最近一次运行结果" sx={{ bgcolor: '#0d1117', color: '#c9d1d9', borderRadius: 1.5, border: '1px solid #30363d', overflow: 'hidden' }}>
    <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, py: 1.5, bgcolor: '#161b22', borderBottom: '1px solid #30363d' }}>
      <Box aria-hidden="true" sx={{ color: '#e3b341', letterSpacing: 3 }}>● ● ●</Box>
      <Typography variant="subtitle2" sx={{ flex: 1 }}>最近一次运行结果</Typography>
      <Chip size="small" label={stateLabels[state] || state} sx={{ bgcolor: '#21262d', color: state === 'success' ? '#7ee787' : state === 'failed' ? '#ff7b72' : '#e3b341', border: '1px solid #30363d' }} />
    </Stack>
    <Box sx={{ p: 2, fontFamily: 'Consolas, Monaco, monospace', fontSize: 13, lineHeight: 1.9, overflowWrap: 'anywhere' }}>
      <Box sx={{ color: '#8b949e', mb: 1 }}>时间：北京时间（UTC+8）{['queued', 'running'].includes(state) ? ' · 每5秒自动刷新' : ''}</Box>
      {job.taskId && <Box sx={{ color: '#8b949e' }}>任务 ID：{job.taskId}</Box>}
      {detailed && result.startedAt && <Box>开始：{timestamp(result.startedAt)}</Box>}
      {detailed && result.finishedAt && <Box>完成：{timestamp(result.finishedAt)}　{typeof result.durationSeconds === 'number' ? `耗时 ${result.durationSeconds.toFixed(2)} 秒` : ''}</Box>}
      {!!counters.length && <Box sx={{ my: 1.5, py: 1, borderTop: '1px dashed #30363d', borderBottom: '1px dashed #30363d' }}>{counters.map(line => <Box key={line}>{line}</Box>)}</Box>}
      <Box role="log" aria-label="统计任务运行日志" aria-live="polite" sx={{ maxHeight: 360, overflowY: 'auto' }}>
        {logs.length ? logs.map((line, index) => <Box key={index} sx={{ color: colors[line.level] || '#c9d1d9', whiteSpace: 'pre-wrap' }}>[{timestamp(line.at)}] [{line.level}] {line.message}</Box>) : <Box sx={{ color: '#8b949e' }}>尚无运行记录。点击“立即统计”或等待下一次定时执行。</Box>}
      </Box>
      <Box sx={{ color: '#8b949e', mt: 1 }}>采集数量指本次读取的节点计时明细，不是新增工单数；没有待统计明细时，任务也可以正常成功。</Box>
    </Box>
  </Box>;
}
