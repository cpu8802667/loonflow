# 企业认证上线说明

进入「系统设置 → 登录认证 → 企业认证」。保留一个独立本地管理员账号。新源默认关闭登录、自动建号和定时同步。使用自动跳转后可访问 /signIn?local=1 进入本地登录。

## 部署

在 backend 目录安装 requirements/common.txt，执行 python manage.py migrate。Web、Worker 和 Beat 共用数据库、Redis 配置和稳定的 ENCRYPTION_KEY。每套环境单独生成密钥并妥善备份。变更密钥前迁移已保存的凭据。更新前端并重启 Web 服务。

单独启动以下两个进程。每套环境只启一个认证 Beat，使用独立调度文件。Windows 本地测试可给 worker 增加 --pool=solo。

```sh
celery -A tasks:app worker -Q loonflow_auth_sync -n auth@%h -l INFO
celery -A auth_celery:app beat -s celerybeat-auth -l INFO
```

## AD 与 OpenLDAP

1. 新建认证源，先保持登录关闭。填写域控 DNS 名称、只读绑定账号、密码和根 DN。默认 LDAPS 636，可切换 StartTLS 389。内部 CA 使用 PEM 证书。不要上传私钥。
2. 保存后读取 OU，可选多个范围或粘贴 DN，按回车添加。默认递归，可选择仅直属用户。排除范围包含子树。用户组限制只匹配直接 memberOf。AD 用 objectGUID，OpenLDAP 用 entryUUID。
3. 设置姓名、邮箱等属性。邮箱必须有效且全局唯一。部门、主管和工号只作为外部身份资料。AD 禁用和到期优先拒绝。按企业实际属性新增启用条件，例如 extensionAttribute1 允许值为 在职,试用。缺失条件属性会中止本批写入。
4. 在「测试同步」使用测试账号验证密码与映射。仅输入账号时只查目录。已有普通用户可由超管按目录唯一 ID 和本地邮箱绑定。自动匹配仅对无角色普通账号开放，工号取自其他来源已同步的身份资料。避免使用可由本人修改的属性。新用户需开启自动创建。
5. 先预览，再于十分钟内确认同步。首次执行、修改配置后均需预览。立即同步通过独立队列执行。定时默认每 30 分钟检查，AD 同域控使用 USN 增量，至少每 24 小时全量，域控变化回到全量。OpenLDAP 每次全量。查看最近十次记录，修复异常后可手动重试。
6. 全量空结果、分页异常或超过停用阈值会阻止写入。超过当前已绑定启用普通用户的 5% 或达到 50 人时触发保护，小范围试点停用一人也可能触发。连续两次完整全量缺失才纳入停用。成功停用后不会自动恢复。关闭定时任务不会关闭登录，关闭登录也不会停止同步。仅登录检查不会批量更新本地状态。

## 企业 OIDC

在服务端环境变量 OIDC_ALLOWED_HOSTS 中用英文逗号列出允许的主机及非默认端口，包含发现地址、授权、令牌和 JWKS 端点。仅允许受信任的企业身份平台，变更后重启 Web。微软默认允许 login.microsoftonline.com。旧微软入口需使用具体目录租户 ID，保留 Graph User.Read 授权和原回调。

新建企业 OIDC，填写 HTTPS Issuer、Client ID、密钥，向平台登记页面所示 https://工单域名/signIn 回调。平台需支持发现文档、授权码、PKCE S256、client_secret_post 和 RS256。映射数据取自 ID Token。自动创建需包含 name、email 和布尔值 email_verified=true。已有账号优先通过 sub 手动绑定。测试发现服务只验证元数据，需要使用测试用户完成一次浏览器登录再向全员开放。

## 验收

用普通测试账号分别确认登录、未登录批量创建、OU 排除、离职停用、旧令牌拒绝和本地管理员应急登录。观察同步日志，确认无冲突后再扩大目录范围。首次全量预览会读取目录，请先选小范围 OU。
