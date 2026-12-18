import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import HelpOutline from '@mui/icons-material/HelpOutline';
import { useState } from 'react';
import useSnackbar from '../../../hooks/useSnackbar';

const example = `import hashlib
import os
import time
import requests

# 在接入系统的服务端配置，不能放在浏览器前端。
base_url = os.environ["AIOFLOW_BASE_URL"].rstrip("/")
token = os.environ["AIOFLOW_APP_TOKEN"]
timestamp = str(int(time.time()))  # Unix 时间戳，秒
signature = hashlib.md5((timestamp + token).encode("utf-8")).hexdigest()

headers = {
    "appname": os.environ["AIOFLOW_APP_NAME"],
    "tenantid": os.environ["AIOFLOW_TENANT_ID"],
    "email": os.environ["AIOFLOW_USER_EMAIL"],
    "timestamp": timestamp,
    "signature": signature,
    "Content-Type": "application/json",
}
# 只查询工单，不创建、审批或发送通知。
response = requests.get(
    base_url + "/api/v1.0/tickets",
    headers=headers,
    params={"category": "owner", "page": 1, "per_page": 10},
    timeout=15,
)
response.raise_for_status()
result = response.json()
if result.get("code") != 0:
    raise RuntimeError(result.get("msg", "请求失败"))
print(result["data"])
`;

export default function ApplicationIntegrationGuide() {
  const { showMessage } = useSnackbar();
  const [open, setOpen] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(example); showMessage('接入示例已复制', 'success'); }
    catch { showMessage('复制失败，请手动选中示例复制', 'error'); }
  };
  return <>
    <Box sx={{ mx: 2, my: 1 }}><Button startIcon={<HelpOutline />} onClick={() => setOpen(true)}>应用接入说明</Button></Box>
    <Dialog open={open} onClose={() => setOpen(false)} maxWidth="md" fullWidth aria-labelledby="application-integration-title">
      <DialogTitle id="application-integration-title">应用接入说明</DialogTitle>
      <DialogContent dividers><Stack spacing={2}>
      <Typography variant="body2">1. 新建应用，保存后点击该应用“编辑”，复制 Token。appname 使用应用名称，不是应用 ID。</Typography>
      <Typography variant="body2">2. 在工作流“高级设置 → 定制配置”中，将该应用加入授权应用并保存对应版本。添加应用本身不等于已获工单权限。</Typography>
      <Typography variant="body2">3. 从“租户管理”获取租户 ID，选择同一租户中有效的操作人邮箱。创建工单、审批等操作还需满足相应工作流及处理人权限。</Typography>
      <Typography variant="body2">4. 外部系统服务端为每次请求生成新时间戳和签名，通过以下请求头调用接口。</Typography>
      <Table size="small"><TableHead><TableRow><TableCell>请求头</TableCell><TableCell>填写说明</TableCell></TableRow></TableHead><TableBody>
        {[
          ['appname', '创建应用时填写的名称，须完全一致'],
          ['tenantid', '应用所属租户的 ID，可在租户信息页获取'],
          ['email', '实际操作人的系统账号邮箱，须属于该租户'],
          ['timestamp', '当前 Unix 时间戳（秒），不是毫秒'],
          ['signature', 'MD5(timestamp + Token)，UTF-8 编码，32位小写十六进制；直接拼接，不加分隔符'],
          ['Content-Type', 'application/json（提交 JSON 请求体时）'],
        ].map(([name, detail]) => <TableRow key={name}><TableCell sx={{ fontFamily: 'monospace' }}>{name}</TableCell><TableCell>{detail}</TableCell></TableRow>)}
      </TableBody></Table>
      <Alert severity="info">签名有效时间为前后120秒，请保持服务器时间准确。应用签名调用不要同时携带 Authorization 请求头；携带 Bearer 令牌时系统会按个人身份认证。</Alert>
      <Alert severity="warning">Token 是服务端密钥，不要写入网页代码、公开仓库或日志。应用 Token 用于生成签名，不是直接作为 Bearer Token 使用。生产环境通过 HTTPS 接入。</Alert>
      <Stack direction="row" alignItems="center" justifyContent="space-between"><Typography fontWeight={600}>Python 查询示例</Typography><Button onClick={copy}>复制示例</Button></Stack>
      <Typography variant="body2">先安装 requests，并配置示例中的5个环境变量：服务地址、应用 Token、应用名称、租户 ID、操作人邮箱。服务地址填写 Aioflow 后端地址，不包含 /api/v1.0。</Typography>
      <Box component="pre" sx={{ p: 2, m: 0, bgcolor: 'grey.100', borderRadius: 1, overflowX: 'auto', fontSize: 12 }}>{example}</Box>
      <Typography variant="body2">常见排查：401 通常检查请求头、签名、秒级时间戳和 Token；业务返回 code 不为0时查看 msg，检查工作流授权、操作人权限及流程是否已禁用。</Typography>
      </Stack></DialogContent>
      <DialogActions><Button onClick={() => setOpen(false)}>关闭</Button></DialogActions>
    </Dialog>
  </>;
}
