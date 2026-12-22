import RemoteUserPicker from '../../../commonComponents/RemoteUserPicker';
import { Alert, Autocomplete, Box, CircularProgress, Stack, TextField, Typography } from '@mui/material';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getDeptPaths } from '../../../../services/dept';
import { getSimpleUsers } from '../../../../services/user';
import { getSimpleRoles } from '../../../../services/role';
import { IpermissionInfo } from '../../../../types/workflow';

type Option = { label: string; value: string };
type Kind = 'user' | 'role' | 'dept';
async function fetchOptions(kind: Kind, search: string, ids: string[] = []): Promise<Option[]> {
    const response = kind === 'user' ? await getSimpleUsers(search, ids.join(','), 1, 1000)
        : kind === 'role' ? await getSimpleRoles(search, ids.join(','), 0, 1000)
            : await getDeptPaths(search, ids.join(','), 1, 1000);
    if (response.code !== 0) throw new Error(response.msg || '加载选项失败');
    const data = response.data;
    const rows = kind === 'user' ? data.userInfoList : kind === 'role' ? data.roleInfoList : data.deptPathList;
    return (rows || []).map((item: any) => ({ value: item.id,
        label: kind === 'user' && item.alias ? `${item.name}(${item.alias})` : item.path || item.name }));
}

export function PermissionPicker({ label, kind, ids, onChange }: { label: string; kind: Kind; ids: string[]; onChange: (ids: string[]) => void }) {
    const [options, setOptions] = useState<Option[]>([]);
    const [selected, setSelected] = useState<Option[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const sequence = useRef(0);
    const idsKey = JSON.stringify(ids);
    useEffect(() => {
        let cancelled = false;
        const values: string[] = JSON.parse(idsKey);
        if (!values.length) { setSelected([]); return; }
        fetchOptions(kind, '', values).then(items => {
            if (!cancelled) setSelected(values.map(id => items.find(item => item.value === id) || { value: id, label: '已失效的授权对象' }));
        }).catch(() => { if (!cancelled) setError('已选授权加载失败，请重试'); });
        return () => { cancelled = true; };
    }, [kind, idsKey]);
    const search = useCallback(async (value: string) => {
        const request = ++sequence.current;
        setLoading(true); setError('');
        try {
            const items = await fetchOptions(kind, value);
            if (request === sequence.current) setOptions(items);
        } catch (err) {
            if (request === sequence.current) { setError('加载失败，请重新打开或搜索'); setOptions([]); }
        } finally { if (request === sequence.current) setLoading(false); }
    }, [kind]);
    return <Autocomplete multiple options={options} value={selected.filter(item => ids.includes(item.value))}
        onOpen={() => void search('')} onChange={(_, values) => { setSelected(values); onChange(values.map(item => item.value)); }}
        onInputChange={(_, value, reason) => { if (reason === 'input' || reason === 'clear') void search(value); }}
        filterOptions={items => items} getOptionLabel={item => item.label}
        isOptionEqualToValue={(a, b) => a.value === b.value} loading={loading}
        noOptionsText={error || '暂无匹配项'} loadingText="正在加载…" size="small" fullWidth
        renderInput={params => <TextField {...params} label={label} placeholder="点击选择或输入关键词搜索"
            error={!!error} helperText={error} InputProps={{ ...params.InputProps, endAdornment: <>
                {loading && <CircularProgress size={18} />}{params.InputProps.endAdornment}</> }} />} />;
}

export default function PermissionConfig({ permissionConfig, onPermissionConfigChange }: {
    permissionConfig: IpermissionInfo; onPermissionConfigChange: (config: IpermissionInfo) => void;
}) {
    const configRef = useRef(permissionConfig);
    configRef.current = permissionConfig;
    const update = (key: keyof IpermissionInfo, ids: string[]) => {
        const next = { ...configRef.current, [key]: ids };
        configRef.current = next;
        onPermissionConfigChange(next);
    };
    const picker = (key: keyof IpermissionInfo, label: string, kind: Kind) => kind === 'user' ? <RemoteUserPicker key={key} label={label} ids={permissionConfig[key] || []} onChange={ids => update(key, ids)} /> : <PermissionPicker key={key}
        label={label} kind={kind} ids={permissionConfig[key] || []} onChange={ids => update(key, ids)} />;
    return <Box sx={{ maxWidth: 760 }}><Stack spacing={3}>
        <Alert severity="info">人员、角色或部门满足任意一项即获得权限。工单干预权限包含查看权限；角色成员调整后实时生效。</Alert>
        <Stack spacing={2}><Typography fontWeight={600}>流程管理员</Typography>
            {picker('adminIdList', '管理员（可多选）', 'user')}
            {picker('adminRoleIdList', '管理员角色', 'role')}</Stack>
        <Stack spacing={2}><Typography fontWeight={600}>工单干预</Typography>
            {picker('dispatcherIdList', '工单干预人员', 'user')}
            {picker('dispatcherRoleIdList', '工单干预角色', 'role')}</Stack>
        <Stack spacing={2}><Typography fontWeight={600}>工单查看</Typography>
            {picker('viewerIdList', '工单查看人员', 'user')}
            {picker('viewerRoleIdList', '工单查看角色', 'role')}
            {picker('viewerDeptIdList', '工单查看部门（包含下级部门）', 'dept')}</Stack>
    </Stack></Box>;
}
