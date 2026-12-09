企业应用通知
============

入口：系统设置 → 通知管理。支持企业微信企业应用、飞书企业自建应用、钉钉企业内部应用及已有钩子。

企业微信填写 CorpId、AgentId、应用Secret。企业应用需有发送消息权限、配置可见范围；按企业微信要求配置服务端可信IP。飞书填写App ID、App Secret，启用机器人能力及消息发送权限，发布版本并将接收人加入应用可用范围。钉钉填写AppKey、AppSecret、AgentId，配置工作通知权限及应用可见范围。

用户映射每行格式为“系统邮箱=平台用户ID”。企业微信使用企业通讯录UserID，钉钉使用企业UserID；飞书可直接按系统邮箱发送，或选择UserID、OpenID并填写映射。OpenID属于具体应用，不可跨应用复用。通知渠道的Secret加密保存，编辑时留空保留，不回传明文。

新增渠道默认关闭自动通知。先配置并保存，列表点击“测试通知”，输入单个明确的接收人，点击“预览测试”；预览不会访问平台，也不会发送消息。核对应用标识、接收人、固定测试内容及一次一条后再确认。服务器默认关闭真实测试；明确确认测试范围后，设置环境变量 NOTIFICATION_LIVE_TEST_ENABLED=true 并由管理员重启后端，才可点击真实发送。确认凭证2分钟有效、一次使用，重复点击不会再次发送。网络超时可能代表结果未知，应先检查客户端后决定是否重新测试。不要向全员或无关人员发送测试。

正式使用需在渠道启用“工单自动通知”，并在对应工作流版本高级设置选中渠道。工作流按待处理节点的实际人员发送，后台需要运行 Celery worker（队列loonflow）。修改发送代码后需安排重启worker；重启前先检查现有队列，避免未经确认发送已有任务。多个渠道独立处理，失败会报告且不自动重试已成功的收件人。

HTTP超时、平台错误码、企业微信无效接收人会明确反馈。飞书/钉钉返回成功仅表示平台接受请求，应在客户端确认最终收到。

官方文档：

* 企业微信：https://developer.work.weixin.qq.com/document/path/90236
* 飞书消息：https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/im-v1/message/create
* 钉钉工作通知：https://open.dingtalk.com/document/orgapp/asynchronous-sending-of-enterprise-session-messages
