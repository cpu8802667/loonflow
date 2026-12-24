import React, { useEffect, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import apiClient from '../../../services/api';

const url = '/api/v1.0/manage/identity_sources';
const kinds: Record<string, string> = {
  ad: '微软 AD',
  ldap: 'OpenLDAP',
  oidc: '企业 OIDC',
  saml: 'SAML 2.0',
  cas: 'CAS 3.0',
};
const defaults = (kind: string) => ({
  name: kinds[kind],
  kind,
  enabled: false,
  position: 0,
  scheduled: false,
  config: JSON.stringify({
    hosts: [],
    include: [],
    exclude: [],
    minutes: 30,
    rules: [],
    redirect: window.location.origin + '/signIn',
    fields: ['name', 'email', 'phone', 'alias'].map((target, i) => ({
      target,
      mode: 'ignore_empty',
      op: 'copy',
      attr: (kind === 'oidc'
        ? ['name', 'email', 'phone_number', 'preferred_username']
        : [
            kind === 'ad' ? 'displayName' : 'cn',
            'mail',
            'telephoneNumber',
            kind === 'ad' ? 'sAMAccountName' : 'uid',
          ])[i],
    })),
  }),
});
type Item = ReturnType<typeof defaults> & {
  id?: string;
  revision?: string;
  runs?: Array<{ started: string; finished: string; result: any }>;
};

export default function IdentitySources() {
  const [items, setItems] = useState<Item[]>([]);
  const [item, set] = useState<Item>(defaults('ad'));
  const [open, show] = useState(false);
  const [tab, select] = useState(0);
  const [result, message] = useState('');
  const [busy, wait] = useState(false);
  const [ous, options] = useState<string[]>([]);
  const [input, change] = useState<Record<string, string>>({});
  const load = async () => {
    const { data } = await apiClient.get(url);
    if (data.code !== 0) throw new Error(data.msg);
    setItems(data.data.items);
    return data.data.items as Item[];
  };
  useEffect(() => {
    load().catch(() => message('无法读取认证源'));
  }, []);
  const edit = (v: Item) => {
    set(v);
    show(true);
    select(0);
    change({});
    options([]);
    setAudit([]);
    setPeople([]);
    message('');
  };
  const c = JSON.parse(item.config);
  const enterprise = ['cas', 'saml'].includes(item.kind);
  const oidc = item.kind === 'oidc' || enterprise;
  const [audit, setAudit] = useState<
    { time: string; owner: string; recipient: string; actor: string; count: number }[]
  >([]);
  const [people, setPeople] = useState<
    { id: string; name: string; email: string; pending: number; manager: string }[]
  >([]);
  const dirty = !items.some((i) => i === item) || !!input.secret;
  const update = (key: string, value: any) =>
    set({ ...item, config: JSON.stringify({ ...c, [key]: value }) });
  const run = async (action: string) => {
    if (
      ['sync', 'schedule', 'bind'].includes(action) &&
      !window.confirm(
        action === 'bind' ? '确认绑定此身份到现有账号？' : '确认按已保存的规则同步用户并更新账号状态？',
      )
    )
      return;
    if (
      action === 'handover' &&
      !window.confirm(
        '确认将 ' +
          people.find((p) => p.id === input.owner)?.email +
          ' 的未处理任务交给 ' +
          input.recipient +
          '？已完成的审批记录会保留。',
      )
    )
      return;
    wait(true);
    message('');
    try {
      const { data } = await apiClient.post(url, {
        action,
        id: item.id,
        revision: item.revision,
        ...(action === 'save'
          ? { ...item, runs: undefined, secret: input.secret }
          : action === 'test'
            ? { login: input.login, password: input.password }
            : action === 'bind'
              ? { subject: input.subject, email: input.email }
              : action === 'handover'
                ? { owner: input.owner, recipient: input.recipient }
                : {}),
      });
      if (data.code !== 0) throw new Error(data.msg);
      const next = (await load()).find((i) => i.id === (data.data.id || item.id));
      if (next) set(next);
      change({ ...input, password: '', secret: '' });
      if (data.data.history) setAudit(data.data.history);
      if (action === 'departures') {
        setPeople(data.data.items);
        change({});
        message(data.data.items.length ? '请选择停用账号' : '暂无待交接账号');
        return;
      }
      if (action === 'handover') {
        setPeople([]);
        change({});
        message('已移交 ' + data.data.moved + ' 个节点，剩余 ' + data.data.remaining + ' 张工单。');
        return;
      }
      if (action === 'ous') options(data.data.ous);
      message(
        action === 'preview'
          ? `扫描 ${data.data.total} 人，新增 ${data.data.created}，已绑定 ${data.data.updated}，拟绑定 ${data.data.bound}，冲突 ${data.data.conflicts}（${data.data.samples.join('、') || '无'}），缺失 ${data.data.missing} 人，拟停用 ${data.data.disabled} 人。${data.data.guarded ? '已触发保护，无法执行' : '可继续同步'}` +
              (data.data.organization?.length
                ? '\n来源样例（姓名 / 部门 / 主管，最多十人）\n' +
                  data.data.organization
                    .map((v: any) => [v.name, v.department || '—', v.manager || '—'].join(' / '))
                    .join('\n')
                : '')
          : action === 'test'
            ? JSON.stringify(data.data, null, 2)
            : action === 'sync'
              ? '已提交，请刷新记录查看结果'
              : '操作成功',
      );
    } catch (e: any) {
      message(e.message || '操作失败');
    } finally {
      wait(false);
    }
  };
  const field = (key: string, label: string, multi = false) => (
    <TextField
      size="small"
      label={label}
      multiline={multi}
      minRows={multi ? 2 : undefined}
      value={c[key] ?? ''}
      onChange={(e) => update(key, e.target.value)}
    />
  );
  const param = (key: string, label: string) => (
    <TextField
      size="small"
      label={label}
      type={['password', 'secret'].includes(key) ? 'password' : 'text'}
      autoComplete="off"
      value={input[key] || ''}
      onChange={(e) => change({ ...input, [key]: e.target.value })}
    />
  );
  const check = (key: string, label: string) => (
    <FormControlLabel
      label={label}
      control={<Checkbox checked={!!c[key]} onChange={(e) => update(key, e.target.checked)} />}
    />
  );
  const list = (key: string, label: string) => (
    <Autocomplete
      multiple
      freeSolo
      autoSelect
      size="small"
      options={key === 'hosts' ? [] : ous}
      value={c[key] || []}
      onChange={(_, v) => update(key, v)}
      renderInput={(p) => <TextField {...p} label={label} />}
    />
  );
  const button = (action: string, label: string) => (
    <Button disabled={busy || dirty} onClick={() => run(action)}>
      {label}
    </Button>
  );
  const rows = (key: string) =>
    c[key].map((r: any, i: number) => {
      const patch = (v: any) =>
        update(
          key,
          c[key].map((o: any, n: number) => (i === n ? { ...o, ...v } : o)),
        );
      const cell = (k: string, label: string, opts?: Record<string, string>) => (
        <TextField
          size="small"
          sx={{ minWidth: 120, flex: 1 }}
          select={!!opts}
          label={label}
          value={r[k] || ''}
          onChange={(e) => patch({ [k]: e.target.value })}
        >
          {opts &&
            Object.entries(opts).map(([v, l]) => (
              <MenuItem key={v} value={v}>
                {l}
              </MenuItem>
            ))}
        </TextField>
      );
      return (
        <Stack key={i} direction={{ xs: 'column', md: 'row' }} spacing={1}>
          {cell('attr', '源属性')}
          {key === 'fields' ? (
            <>
              {cell('target', '用户字段', {
                name: '姓名',
                email: '邮箱',
                alias: '别名',
                phone: '电话',
                employee: '工号',
                department: '部门',
                title: '职位',
                company: '公司',
                manager: '主管',
              })}
              {cell('op', '转换', {
                copy: '复制 / 拼接',
                lower: '小写',
                upper: '大写',
                constant: '常量',
                date: '日期',
                enum: '枚举',
                bit: '位掩码',
              })}
              {r.op === 'enum' && cell('options', '如 1=在职,2=离职')}
              {r.op === 'bit' && cell('mask', '掩码')}
              {cell('default', '默认值')}
              {cell('mode', '更新策略', {
                always: '覆盖',
                ignore_empty: '忽略空值',
                only_empty: '仅填空',
                on_create: '仅创建',
                never: '不同步',
              })}
            </>
          ) : (
            <>
              {cell('values', '匹配值，英文逗号分隔')}
              <FormControlLabel
                label="排除匹配值"
                control={<Checkbox checked={!!r.deny} onChange={(e) => patch({ deny: e.target.checked })} />}
              />
            </>
          )}
          <Button
            onClick={() =>
              update(
                key,
                c[key].filter((_: any, n: number) => n !== i),
              )
            }
          >
            移除
          </Button>
        </Stack>
      );
    });
  return (
    <Stack spacing={1} mb={3}>
      <Typography variant="h6">企业认证</Typography>
      <Stack direction="row">
        {Object.keys(kinds).map((k) => (
          <Button key={k} onClick={() => edit(defaults(k))}>
            新增 {kinds[k]}
          </Button>
        ))}
      </Stack>
      {items.map((i) => (
        <Stack key={i.id} direction="row" alignItems="center" spacing={2}>
          <Typography>
            {i.name} · {kinds[i.kind]} · 登录{i.enabled ? '启用' : '停用'} {i.scheduled ? '· 定时同步中' : ''}
          </Typography>
          <Button onClick={() => edit(i)}>管理</Button>
        </Stack>
      ))}
      {!open && result && <Alert severity="warning">{result}</Alert>}
      <Dialog open={open} maxWidth="md" fullWidth onClose={() => !busy && show(false)}>
        <DialogTitle>
          {kinds[item.kind]} · {item.name}
        </DialogTitle>
        <Tabs value={tab} onChange={(_, v) => select(v)}>
          <Tab label="连接设置" />
          <Tab label="字段映射" />
          <Tab label={oidc ? '身份绑定' : '测试同步'} />
          {!oidc && <Tab label="组织同步" />}
          {!oidc && <Tab label="离职交接" />}
        </Tabs>
        <DialogContent dividers>
          <Stack spacing={2} pt={1}>
            {tab === 0 && (
              <>
                <Stack direction="row" spacing={2}>
                  <TextField
                    size="small"
                    label="登录名称"
                    value={item.name}
                    onChange={(e) => set({ ...item, name: e.target.value })}
                  />
                  <TextField
                    size="small"
                    type="number"
                    label="显示顺序"
                    value={item.position}
                    onChange={(e) => set({ ...item, position: Number(e.target.value) })}
                  />
                  <FormControlLabel
                    label="启用登录"
                    control={
                      <Checkbox
                        checked={item.enabled}
                        onChange={(e) => set({ ...item, enabled: e.target.checked })}
                      />
                    }
                  />
                </Stack>
                {enterprise ? (
                  <>
                    {field('issuer', item.kind === 'cas' ? 'CAS 服务根地址（不含 /login）' : 'IdP 登录地址')}
                    {item.kind === 'saml' && (
                      <>
                        {field('entity', 'IdP Entity ID')}
                        {field('client', 'SP Entity ID')}
                        {field('cert', 'IdP 签名公钥证书 PEM', true)}
                      </>
                    )}
                    <Alert severity="info">
                      仅超管可配置。请先设置服务端 SSO_PUBLIC_ORIGIN 和 SSO_ALLOWED_HOSTS。回调路径为
                      /api/v1.0/manage/auth/enterprise，CAS 需允许动态 state 参数。保存后可校验配置。
                    </Alert>
                  </>
                ) : oidc ? (
                  <>
                    {field('issuer', 'Issuer 地址')}
                    {field('client', 'Client ID')}
                    {field('redirect', '回调地址')}
                    {field('scope', 'Scope（默认 openid profile email）')}
                    {check('auto', '自动跳转（登录地址附加 ?local=1 可跳过）')}
                    <Alert severity="info">
                      请在服务端 OIDC_ALLOWED_HOSTS 中允许身份平台和密钥端点域名。使用授权码、PKCE 和 RS256。
                    </Alert>
                  </>
                ) : (
                  <>
                    {list('hosts', '服务器域名，按回车添加备用节点')}
                    {item.kind === 'ad' && field('domain', '域短名（可选，用于域名与账号组合登录）')}
                    {field('port', '端口（默认 LDAPS 636）')}
                    {check('starttls', '使用 StartTLS（默认 389）')}
                    {field('ca', '企业 CA 证书 PEM（可选）', true)}
                    {field('bind', '只读账号 DN 或 UPN')}
                    {field('base', '搜索根 DN')}
                    {button('ous', '读取 OU 选项')}
                    {list('include', '包含 OU（留空使用根 DN，可手动输入）')}
                    {list('exclude', '排除 OU')}
                    {check('onelevel', '仅查询直属用户')}
                    {field('group', '限定成员组 DN（可选，直接成员）')}
                    {field('minutes', '同步间隔（分钟）')}
                  </>
                )}
                {!enterprise && (
                  <>
                    {param('secret', (oidc ? 'Client Secret' : '绑定密码') + (item.id ? '（留空保留）' : ''))}
                    <TextField
                      size="small"
                      select
                      label="首次匹配（自动绑定需超管配置，仅限无角色普通账号）"
                      value={c.match || ''}
                      onChange={(e) => update('match', e.target.value)}
                    >
                      <MenuItem value="">仅手动绑定</MenuItem>
                      {oidc ? (
                        <MenuItem value="email">经平台验证的唯一邮箱</MenuItem>
                      ) : (
                        <MenuItem value="employee">其他来源已同步的唯一工号</MenuItem>
                      )}
                    </TextField>
                  </>
                )}
                {check('create', '自动创建普通用户（已有邮箱请先绑定）')}
              </>
            )}
            {tab === 1 && (
              <>
                <Typography>属性用英文逗号分隔可拼接。工号、部门等资料仅保存到外部身份。</Typography>
                {rows('fields')}
                <Button
                  onClick={() =>
                    update('fields', [
                      ...c.fields,
                      { attr: '', target: 'employee', mode: 'ignore_empty', op: 'copy' },
                    ])
                  }
                >
                  添加字段
                </Button>
                <Typography>启用条件</Typography>
                {item.kind === 'ad' && (
                  <Alert severity="info">
                    AD 禁用或到期时拒绝登录。可增加 employeeStatus 等在职条件，缺失属性会中止同步。
                  </Alert>
                )}
                {rows('rules')}
                <Button
                  onClick={() => update('rules', [...c.rules, { attr: 'employeeStatus', values: '在职' }])}
                >
                  添加条件
                </Button>
                {check('any', '任一条件满足即可（默认全部满足）')}
              </>
            )}
            {tab === 3 && (
              <>
                <Alert severity="info">
                  由超管开启。请先在字段映射中配置部门和主管。组织信息随目录批量同步，原有部门审批规则保持不变。
                </Alert>
                {check('departments', '按部门路径设置主部门（保留人工维护的其他部门）')}
                {c.departments && field('leader', '新部门负责人邮箱（留空仅匹配已有部门，路径用 / 分隔）')}
                {check('managers', '按目录 DN 或邮箱匹配直属主管，作为离职交接建议接收人')}
              </>
            )}
            {tab === 4 && (
              <>
                <Alert severity="info">
                  超管可移交同步停用人员的普通待办和草稿。接收人已在同一节点时跳过，请复核剩余工单。
                </Alert>
                {button('departures', '读取停用人员')}
                {audit.length > 0 && (
                  <details>
                    <summary>最近交接记录</summary>
                    {audit.map((a, i) => (
                      <Typography key={i} variant="body2">
                        {new Date(a.time).toLocaleString()} · {a.owner} → {a.recipient} · {a.count} 个节点 ·
                        操作人 {a.actor}
                      </Typography>
                    ))}
                  </details>
                )}
                {people.length > 0 && (
                  <>
                    <TextField
                      select
                      label="停用账号 · 待办数量"
                      value={input.owner || ''}
                      onChange={(e) =>
                        change({
                          owner: e.target.value,
                          recipient: people.find((p) => p.id === e.target.value)?.manager || '',
                        })
                      }
                    >
                      {people.map((p) => (
                        <MenuItem key={p.id} value={p.id}>
                          {p.name} · {p.email} · {p.pending} 单
                        </MenuItem>
                      ))}
                    </TextField>
                    {param('recipient', '接收人邮箱（默认直属主管）')}
                    {input.owner && input.recipient && button('handover', '确认交接')}
                  </>
                )}
              </>
            )}
            {tab === 2 && (
              <>
                {dirty && (
                  <Alert severity="info">
                    请先保存配置，再测试或同步。修改连接或映射后需重新开启定时同步。
                  </Alert>
                )}
                {!oidc && (
                  <>
                    {param('login', '测试账号（留空预览前十人）')}
                    {param('password', '测试密码（填写后验证登录）')}
                  </>
                )}
                {button('test', enterprise ? '校验配置' : oidc ? '测试发现服务' : '测试连接与映射')}
                <Typography>绑定现有普通账号</Typography>
                {param(
                  'subject',
                  enterprise ? 'NameID 或 CAS 用户名' : oidc ? '用户 sub' : '目录唯一 ID（从映射预览复制）',
                )}
                {param('email', '本地邮箱')}
                {button('bind', '确认绑定')}
                {!oidc && (
                  <>
                    <Alert severity="info">
                      首次执行前请先预览。全量连续两次缺失才停用，空目录、拟停用超过 5% 或达到 50
                      人时阻止同步。
                    </Alert>
                    <Stack direction="row">
                      {button('preview', '同步预览')}
                      {button('sync', '立即同步')}
                      {item.scheduled ? button('stop', '停止定时') : button('schedule', '开启定时')}
                      <Button
                        disabled={dirty || busy}
                        onClick={async () => set((await load()).find((i) => i.id === item.id) || item)}
                      >
                        刷新记录
                      </Button>
                    </Stack>
                    <pre
                      style={{ background: '#121924', color: '#cbead7', padding: 14, whiteSpace: 'pre-wrap' }}
                    >
                      {item.runs
                        ?.map(
                          (r) =>
                            new Date(r.started).toLocaleString() +
                            ' ' +
                            (!r.finished
                              ? '运行中'
                              : r.result.error
                                ? '失败 ' + r.result.error
                                : r.result.guarded
                                  ? '已拦截'
                                  : '完成') +
                            ` 采集 ${r.result.total ?? '-'} 成功 ${r.result.success ?? '-'} 跳过 ${r.result.skipped ?? '-'} 失败 ${r.result.failed ?? '-'} 停用 ${r.result.disabled ?? '-'} 部门 ${r.result.departments ?? '-'} 主管 ${r.result.managers ?? '-'} 未匹配 ${r.result.unresolved ?? '-'}`,
                        )
                        .join('\n') || '暂无同步记录'}
                    </pre>
                  </>
                )}
              </>
            )}
            {result && (
              <Alert
                sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                severity={result.includes('失败') ? 'error' : 'info'}
              >
                {result}
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button
            disabled={busy}
            onClick={() => {
              show(false);
              message('');
            }}
          >
            关闭
          </Button>
          <Button disabled={busy || !dirty} variant="contained" onClick={() => run('save')}>
            保存配置
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
