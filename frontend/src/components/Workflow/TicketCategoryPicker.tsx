import { useEffect, useRef, useState } from 'react';
import { Autocomplete, CircularProgress, TextField } from '@mui/material';
import apiClient from '../../services/api';

export type TicketCategoryOption = { id: string; name: string; prefix: string };
export default function TicketCategoryPicker({ id, legacyPrefix = 'SR-', onChange }: {
  id?: string; legacyPrefix?: string; onChange: (row: TicketCategoryOption | null) => void;
}) {
  const [options, setOptions] = useState<TicketCategoryOption[]>([]), [selected, setSelected] = useState<TicketCategoryOption | null>(null);
  const [query, setQuery] = useState(''), [search, setSearch] = useState(''), [page, setPage] = useState(1), [more, setMore] = useState(false), [loading, setLoading] = useState(false), [error, setError] = useState('');
  const changed = useRef(onChange); changed.current = onChange;
  useEffect(() => { const timer = setTimeout(() => { setSearch(query); setPage(1); }, 300); return () => clearTimeout(timer); }, [query]);
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError('');
    const fetch = async () => {
      const response = await apiClient.get('/api/v1.0/workflows/ticket_categories', { params: { search, page, perPage: 30 } });
      if (response.data.code !== 0) throw Error(response.data.msg);
      const rows: TicketCategoryOption[] = response.data.data.categories;
      let current = rows.find(row => row.id === id);
      if (id && !current) {
        const detail = await apiClient.get('/api/v1.0/workflows/ticket_categories', { params: { ids: id } });
        if (detail.data.code !== 0) throw Error(detail.data.msg);
        current = detail.data.data.categories[0];
      }
      let defaultRow = legacyPrefix !== 'SR-' ? rows.find(row => row.prefix === legacyPrefix) : response.data.data.defaultCategory || rows.find(row => row.prefix === legacyPrefix);
      if (!id && !search && page === 1 && !defaultRow) {
        const defaults = await apiClient.get('/api/v1.0/workflows/ticket_categories', { params: { search: legacyPrefix, perPage: 100 } });
        if (defaults.data.code !== 0) throw Error(defaults.data.msg);
        defaultRow = defaults.data.data.categories.find((row: TicketCategoryOption) => row.prefix === legacyPrefix) || response.data.data.defaultCategory;
      }
      if (cancelled) return;
      const backfill = current || (!id && !search ? defaultRow : undefined);
      const available = backfill && !rows.some(row => row.id === backfill.id) ? [...rows, backfill] : rows;
      setOptions(previous => page === 1 ? available : Array.from(new Map([...previous, ...available].map(row => [row.id, row])).values()));
      setMore(rows.length === 30);
      if (id) setSelected(current || null);
      else if (!search && page === 1) {
        setSelected(defaultRow || null);
        if (defaultRow) changed.current(defaultRow);
      }
    };
    fetch().catch(err => { if (!cancelled) setError(err.message || '类型加载失败'); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [id, search, page, legacyPrefix]);
  return <Autocomplete options={options} value={selected} size="medium" loading={loading} disableClearable filterOptions={rows => rows}
    getOptionLabel={row => `${row.name}（${row.prefix}）`} isOptionEqualToValue={(a, b) => a.id === b.id}
    onChange={(_, row) => { setSelected(row); changed.current(row); }}
    onInputChange={(_, value, reason) => { if (reason === 'input' || reason === 'clear') setQuery(value); }}
    ListboxProps={{ onScroll: event => { const list = event.currentTarget; if (more && !loading && list.scrollTop + list.clientHeight >= list.scrollHeight - 32) setPage(value => value + 1); } }}
    noOptionsText={error || '请先在工单类型管理中创建类型'} loadingText="加载中…"
    renderInput={params => <TextField {...params} label="工单类型" required error={!!error}
      helperText={error || (selected ? `编号示例：${selected.prefix}${new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '')}0001；前缀由类型统一维护。` : '选择所属类型，支持关键词搜索。')}
      InputProps={{ ...params.InputProps, endAdornment: <>{loading && <CircularProgress size={18} />}{params.InputProps.endAdornment}</> }} />} />;
}
