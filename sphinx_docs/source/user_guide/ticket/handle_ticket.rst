Handle Tickets
================

After signing in to Loonflow, open your pending tickets from the left sidebar via **Workbench** or through **Ticket Management → My Duty**. Click **Detail** in the **Action** column to view a ticket. The detail page contains three main areas:

  .. figure:: ../../images/ticket_detail_page.png
    :width: 100%
    :align: center
    :alt: ticket detail page


  .. figure:: ../../images/workflow_diagram.png
    :width: 100%
    :align: center
    :alt: workflow diagram

Ticket Detail
--------------
Shows all visible or editable fields for the ticket. Actions available to you appear under the fields and fall into four categories:

- edge actions: Actions defined on the outgoing edges of the current workflow node.
- viewer actions: Available to anyone who can view the ticket, e.g., `ADD COMMENT`.
- handler actions: Available to users permitted to handle the ticket, e.g., `FORWARD`, `CONSULT`, `CONSULT_SUBMIT`.
- special actions: Context-specific options such as `CONSULT_SUBMIT` (for assignees during a consultation) or `WITHDRAW` (when withdrawal is allowed on the current node and you are the ticket creator).

Admin Actions
--------------
Visible when you are an administrator, the workflow manager for the ticket, or the ticket’s dispatcher. Options include `FORCE_FORWARD` and `FORCE_CLOSE`.

工单干预
~~~~~~~~

详情中的“工单干预”区域面向系统管理员、流程管理员及通过人员或角色授权的干预人员。

* 强制指派（API操作码保留 ``force_forward``）：选择当前处理分支、目标节点、新处理人并填写必填干预原因。目标可选本工单工作流版本中除结束以外的任意节点，包括开始及已经经过的节点；不可选择其他工作流或版本的节点。同节点指派仅更换处理人，跨节点指派将所选分支迁移到目标节点并生成指定人员的待办，其他活动分支保留。若目标已经活动，则合并到该节点并使用本次指定处理人。自动处理节点被强制指派后按本次指定人员生成待办，不自动执行该节点的钩子或定时器。成功后通知在数据库事务提交后入队。
* 强制关闭：填写必填原因，并确认关闭整个工单。关闭后清理所有待办，已完成或已关闭工单不能继续干预。

干预记录保留操作者、时间和原因；强制指派记录原处理人、新处理人与节点。操作成功返回工单干预列表，普通审批成功仍返回待办列表。通知失败通过后台任务日志单独报告，不要求重复执行已成功的干预操作。

批量关闭
~~~~~~~~

工单干预列表每行只保留“工单干预”和“查看流程”入口。通过复选框选择当前页工单后点击“批量关闭”，填写统一关闭原因并勾选确认；每次最多100张，不跨页保留选择。已结束、已关闭及草稿工单不能勾选。

后台对每张工单独立校验权限和状态、独立提交事务。部分失败不影响其他工单，结果展示成功数量与各失败原因。重复ID仅执行一次；重复提交已关闭工单不会重复关闭或生成日志。关闭事件在提交后排队，排队失败记录日志，不把已提交的关闭误报为失败。

大组织人员选择
~~~~~~~~~~~~~~

权限配置、强制指派和列表创建人筛选共用远程人员选择器。输入姓名、邮箱、手机号后防抖350毫秒查询，每页30人，滚动加载下一页；切换关键词会取消旧请求并忽略过期结果，结果在组件内缓存60秒。已选人员按ID分批回显，不下载整个通讯录。

人员选项接口使用 ``simple_users?options_only=1``，按组织隔离、仅返回有效用户，后端单页上限50人，通过额外一行判断是否还有下一页，不统计全目录总数。原有人员列表接口行为不受影响。

Operation Record
-----------------
Displays the ticket’s activity history, including actor, time, action type, and details of each operation.
