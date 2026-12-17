import { Autocomplete, CircularProgress, TextField } from '@mui/material';
import { useEffect, useState } from 'react';
import { getDeptPaths } from '../../../services/dept';
import { getSimpleRoles } from '../../../services/role';
type Option = { value: string; label: string };
export default function BranchOrganizationPicker({ kind, ids, onChange }: { kind: 'role' | 'dept'; ids: string[]; onChange: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false), [input, setInput] = useState(''), [page, setPage] = useState(1), [query, setQuery] = useState('');
  const [options, setOptions] = useState<Option[]>([]), [selected, setSelected] = useState<Option[]>([]);
  const [loading, setLoading] = useState(false), [more, setMore] = useState(false), [error, setError] = useState('');
  const idsKey = JSON.stringify(ids);
  useEffect(() => {
    let cancelled = false;
    const values: string[] = JSON.parse(idsKey);
    const fetch = async (search: string, current: number, lookup = '') => {
      const response = kind === 'role' ? await getSimpleRoles(search, lookup, current, 30) : await getDeptPaths(search, lookup, current, 30);
      if (response.code !== 0) throw Error(response.msg);
      const rows = kind === 'role' ? response.data.roleInfoList : response.data.deptPathList;
      return (rows || []).map((row: any) => ({ value: String(row.id), label: row.path || row.name }));
    };
    const timer = setTimeout(() => { (async () => {
      setLoading(true); setError('');
      const backfill: Option[] = [];
      for (let i = 0; i < values.length; i += 30) backfill.push(...await fetch('', 1, values.slice(i, i + 30).join(',')));
      if (cancelled) return;
      setSelected(values.map(id => backfill.find(row => row.value === id) || { value: id, label: '已失效的选项' }));
      if (!open) return;
      const rows = await fetch(input.trim(), page);
      if (!cancelled) { setOptions(previous => page === 1 ? rows : Array.from(new Map([...previous, ...rows].map(row => [row.value, row])).values())); setMore(rows.length === 30); }
    })().catch(() => { if (!cancelled) setError('加载失败，请重新搜索'); }).finally(() => { if (!cancelled) setLoading(false); }); }, 150);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [kind, idsKey, input, page, open]);
  useEffect(() => { const timer = setTimeout(() => { setInput(query); setPage(1); }, 350); return () => clearTimeout(timer); }, [query]);
  return <Autocomplete multiple size="small" open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)} options={options} value={selected} loading={loading} filterOptions={rows => rows}
    isOptionEqualToValue={(a, b) => a.value === b.value} getOptionLabel={row => row.label} onChange={(_, rows) => onChange(rows.map(row => row.value))}
    onInputChange={(_, value, reason) => { if (reason === 'input' || reason === 'clear') setQuery(value); }}
    ListboxProps={{ onScroll: event => { const el = event.currentTarget; if (more && !loading && el.scrollTop + el.clientHeight >= el.scrollHeight - 32) setPage(p => p + 1); } }}
    noOptionsText={error || '暂无匹配项'} loadingText="搜索中…" renderInput={params => <TextField {...params} label={kind === 'role' ? '选择工单角色' : '选择部门'} error={!!error}
      helperText={error || '支持关键词搜索，向下滚动加载更多'} InputProps={{ ...params.InputProps, endAdornment: <>{loading && <CircularProgress size={16} />}{params.InputProps.endAdornment}</> }} />} />;
}
