import { Autocomplete, CircularProgress, TextField, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { getUserOptions } from '../../services/user';

export type UserOption = { value: string; label: string };
const toOptions = (rows: any[]): UserOption[] => rows.map(user => ({ value: user.id,
  label: user.alias ? `${user.name}(${user.alias})` : user.name }));

export default function RemoteUserPicker({ label, ids, onChange, multiple = true, readOnly = false, disabled = false }: {
  label: string; ids: string[]; onChange: (ids: string[]) => void; multiple?: boolean; readOnly?: boolean; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [options, setOptions] = useState<UserOption[]>([]);
  const [selected, setSelected] = useState<UserOption[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const cache = useRef(new Map<string, { at: number; options: UserOption[]; more: boolean }>());
  const known = useRef(new Map<string, UserOption>());
  const activeRequest = useRef<AbortController>();
  const sequence = useRef(0);
  const idsKey = JSON.stringify(ids);
  useEffect(() => {
    const controller = new AbortController();
    const values: string[] = JSON.parse(idsKey);
    if (!values.length) { setSelected([]); return; }
    // Resolve only selected IDs, in bounded chunks; never download the directory.
    (async () => {
      const missing = values.filter(id => !known.current.has(id));
      for (let start = 0; start < missing.length; start += 30) {
        const response = await getUserOptions('', 1, missing.slice(start, start + 30).join(','), controller.signal);
        if (response.code !== 0) throw new Error('回显失败');
        toOptions(response.data.userInfoList || []).forEach(item => known.current.set(item.value, item));
      }
      if (!controller.signal.aborted) setSelected(values.map(id => known.current.get(id) || { value: id, label: '已失效的人员' }));
    })().catch(() => { if (!controller.signal.aborted) setError('已选人员加载失败，请重试'); });
    return () => controller.abort();
  }, [idsKey]);

  useEffect(() => {
    if (!open || readOnly || disabled) return;
    const request = ++sequence.current;
    const controller = new AbortController();
    activeRequest.current = controller;
    setLoading(true); setError('');
    const timer = setTimeout(async () => {
      try {
        const key = `${input.trim()}:${page}`;
        let result = cache.current.get(key);
        if (!result || Date.now() - result.at > 60000) {
          const response = await getUserOptions(input.trim(), page, '', controller.signal);
          if (response.code !== 0) throw new Error('加载失败');
          result = { at: Date.now(), options: toOptions(response.data.userInfoList || []), more: !!response.data.hasMore };
          if (cache.current.size >= 40) cache.current.clear();
          cache.current.set(key, result);
        }
        if (controller.signal.aborted || request !== sequence.current) return;
        result.options.forEach(item => known.current.set(item.value, item));
        setOptions(previous => page === 1 ? result!.options : Array.from(new Map([...previous, ...result!.options].map(item => [item.value, item])).values()));
        setMore(result.more);
      } catch {
        if (!controller.signal.aborted) { setError('加载失败，请重新搜索'); setMore(false); }
      } finally { if (!controller.signal.aborted && request === sequence.current) setLoading(false); }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, input, page, readOnly, disabled]);

  if (readOnly) return <Typography variant="body2">{selected.filter(item => ids.includes(item.value)).map(item => item.label).join('、') || (ids.length ? '加载中…' : '—')}</Typography>;

  return <Autocomplete<UserOption, boolean, false, false> multiple={multiple} open={open} disabled={disabled}
    onOpen={() => { setOpen(true); setPage(1); }} onClose={() => { setOpen(false); activeRequest.current?.abort(); }}
    options={options} filterOptions={items => items} loading={loading}
    value={multiple ? selected.filter(item => ids.includes(item.value)) : selected.find(item => ids.includes(item.value)) || null}
    isOptionEqualToValue={(a, b) => a.value === b.value} getOptionLabel={item => item.label}
    onChange={(_, value) => { const values = Array.isArray(value) ? value : value ? [value] : []; setSelected(values); onChange(values.map(item => item.value)); }}
    onInputChange={(_, value, reason) => {
      if (reason === 'input' || reason === 'clear') {
        activeRequest.current?.abort(); ++sequence.current;
        setInput(value); setPage(1); setOptions([]); setMore(false);
      }
    }}
    ListboxProps={{ onScroll: event => { const list = event.currentTarget;
      if (more && !loading && list.scrollTop + list.clientHeight >= list.scrollHeight - 48) setPage(value => value + 1);
    } }}
    noOptionsText={error || '暂无匹配人员'} loadingText="正在搜索…" size="small" fullWidth
    renderInput={params => <TextField {...params} label={label} placeholder="输入姓名、邮箱或手机号检索"
      helperText={error || (more ? '每次加载30人，继续输入关键词或向下滚动加载' : undefined)} error={!!error}
      InputProps={{ ...params.InputProps, endAdornment: <>{loading && <CircularProgress size={18} />}{params.InputProps.endAdornment}</> }} />} />;
}
