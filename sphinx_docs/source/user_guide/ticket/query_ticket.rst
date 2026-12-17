Query tickets
=============

After signing in to Loonflow you can browse different ticket lists. The workbench shows your pending tasks. Under the “Ticket management” menu you will find:

- `My Duty`: tickets currently assigned to you
- `My Owner`: tickets you created
- `My Relation`: tickets you are related to (created by you, previously assigned to you, handled by you, commented by you, or force‑intervened by you)
- `My View`: tickets authorized to you through a person, role, or department grant, including tickets you can intervene in
- `My Intervene`: tickets authorized to you as a dispatcher, through a dispatcher role, or as a workflow administrator
- `All Tickets`: every ticket; only administrators can view and intervene through this entry

查看与干预权限配置
------------------

在工作流定义的“高级设置 → 权限配置”中配置授权：

* 流程管理员：可指定多个人员，保留现有管理能力。
* 工单干预：可指定多个人员和多个角色，允许查看、强制指派和强制关闭。
* 工单查看：可指定多个人员、多个角色和多个部门，仅查看可见字段、流程图和日志，允许留言。

满足任意一项授权即可访问；干预权限包含查看权限，但不自动获得普通审批权限。角色成员实时计算，移出角色或撤销授权后失效。部门授权包含下级部门。授权按工单所属流程版本匹配，新版本的授权不会覆盖旧工单；同一版本的授权修改即时生效。

这两个列表不展示个人未提交草稿。系统管理员可查看全部正式工单、干预运行中工单。干预列表默认筛选“处理中”，可切换全部状态查询历史。无数据时可检查筛选条件及对应版本的权限配置。

列表支持状态筛选并显示当前节点、当前处理人和总耗时；详情及操作接口使用同一权限判定。观察者查看的表单为只读，所有活动分支都隐藏的字段不会显示。

  .. figure:: ../../images/category_tickets.png
    :width: 100%
    :align: center
    :alt: Category Tickets

Each ticket list provides filters above the table: `Keyword`, `Creator`, `Created time range`, and `Workflow` (ticket type). `Keyword` currently supports fuzzy search on the ticket title only. To enable searching by custom fields, set the title field to `Auto Generate` in the workflow form designer and include the desired fields in the title template. The system will then auto-generate titles containing those field values, letting you find tickets via those custom fields.

  .. figure:: ../../images/title_property.png
    :width: 100%
    :align: center
    :alt: title property

.. note::
    if you set title property to "Auto Generate", the system will auto-generate a title for the ticket based on the custom fields. so you must set the title field's permission to "hidden" for the start node.


  .. figure:: ../../images/start_node_title_auto_generate.png
    :width: 100%
    :align: center
    :alt: start node properly if title field is auto_generate
