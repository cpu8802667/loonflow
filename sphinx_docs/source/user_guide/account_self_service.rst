账号注册与自助重置密码
======================

管理员在“组织架构 → 用户及部门 → 用户列表”设置“允许用户自主注册”。默认禁止注册，关闭时登录页注册入口置灰，后端同样拒绝注册。管理员新建用户不受此开关影响。

在“系统设置 → 邮件服务”点击“配置邮件服务”，填写 SMTP 服务器、端口、加密方式、账号、密码或授权码以及发件邮箱。仅支持 STARTTLS 和 SSL/TLS。密码使用后端 SECRET_KEY 派生的密钥加密保存，不回传明文；部署时须保留 SECRET_KEY，变更后需重新保存邮件密码。界面保存配置不会发送测试邮件。

也可通过环境变量 EMAIL_HOST、EMAIL_PORT、EMAIL_HOST_USER、EMAIL_HOST_PASSWORD、DEFAULT_FROM_EMAIL、EMAIL_USE_TLS、EMAIL_USE_SSL 配置全局邮件服务。采用 SSL 时将 EMAIL_USE_TLS 设为 false，EMAIL_USE_SSL 设为 true。租户界面配置优先。

登录页“注册账号”使用邮箱验证码验证，创建普通用户，不自动授予部门、角色或管理员权限。“忘记密码”使用已存在且启用账号的邮箱验证码重置密码，完成后旧 JWT 失效，需重新登录。

验证码10分钟有效，60秒内不可重发，每邮箱每小时最多5次，每IP每小时最多30次，最多5次错误尝试，成功后不可重复使用。未配置邮件服务时界面提示管理员配置，不回显验证码。

部署前执行 python manage.py migrate，应用 account/0005_email_verification.py 迁移。
