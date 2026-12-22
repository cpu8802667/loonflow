"""Read-only history selection for new ticket forms."""
from django.db.models import Q
from django.core.paginator import Paginator
from apps.account.models import User
from apps.ticket.models import Record, CustomField, Node
from apps.workflow.models import Version
from service.exception.custom_common_exception import CustomCommonException
from service.ticket.ticket_search import uuid_value

COPY_TYPES = {'title', 'text', 'textarea', 'number', 'date', 'time', 'datetime',
              'select', 'radio', 'checkbox', 'user', 'department'}


def history_scope(tenant, user, app, workflow, version):
    from service.workflow.workflow_permission_service import workflow_permission_service_ins as permissions
    from service.permission.menu_permission import permissions as menus
    workflow, version = uuid_value(workflow), uuid_value(version)
    if not Version.objects.filter(tenant_id=tenant, workflow_id=workflow, id=version).exists():
        raise CustomCommonException('工作流或版本不存在，请重新打开新建工单')
    app_flows = permissions.get_workflow_id_list_by_permission('api', 'app', app)
    if str(workflow) not in {str(value) for value in app_flows}:
        raise CustomCommonException('应用没有此工作流权限')
    # Only natural completion at the end node qualifies; manual/forced closes do not.
    scope = Record.objects.filter(tenant_id=tenant, workflow_id=workflow, workflow_version_id=version, act_state='finished')
    account = User.objects.get(tenant_id=tenant, id=user)
    if account.type != 'admin':
        allowed = Q(creator_id=user) | Q(ticket_user__user_id=user)
        if menus(tenant, user).intersection({'ticket_view', 'ticket_intervene', 'ticket_all'}):
            grants = permissions.permission_grants(tenant, user, 'view')
            allowed |= Q(workflow_version_id__in=grants.values('version_id'))
        scope = scope.filter(allowed)
    return scope.distinct()


def autofill(tenant, user, app, workflow, version, source=None, keyword='', page=1):
    from service.ticket.ticket_base_service import ticket_base_service_ins as tickets
    from service.workflow.workflow_base_service import workflow_base_service_ins as workflows
    scope = history_scope(tenant, user, app, workflow, version)
    if not source:
        if keyword:
            scope = scope.filter(Q(title__icontains=keyword[:200]) | Q(sn__icontains=keyword[:200]))
        paginator = Paginator(scope.order_by('-created_at', '-id'), 10)
        selected = paginator.get_page(page)
        return {'items': [{'id': str(item.id), 'title': item.title, 'sn': item.sn, 'created_at': item.created_at}
                          for item in selected], 'total': paginator.count, 'page': selected.number}
    ticket = scope.filter(id=uuid_value(source)).first()
    if not ticket or not tickets.ticket_view_permission_check(tenant, ticket.id, user):
        raise CustomCommonException('历史工单不存在、无查看权限、版本不一致或尚未正常办结')
    target, _ = workflows.get_ticket_creation_form(str(workflow), tenant, user, ticket.workflow_version.name)
    source_form = workflows.get_workflow_view_form(tenant, workflow, version)
    from service.ticket.ticket_field_service import ticket_field_service_ins as field_service
    from service.ticket.field_visibility import hidden_linked_fields
    source_values = {'title': ticket.title}
    for saved in CustomField.objects.filter(tenant_id=tenant, ticket=ticket, field_type__in=COPY_TYPES):
        source_values[saved.field_key] = getattr(saved, field_service.get_field_value_column(saved.field_type), None)
    definitions = [field for row in source_form for field in row.get('children', [])]
    active = list(Node.objects.filter(tenant_id=tenant, ticket=ticket, is_active=True).select_related('node'))
    hidden = {field['component_key'] for field in definitions if active and all(
        (node.node.props or {}).get('field_permissions', {}).get(field['component_key']) == 'hidden' for node in active)}
    hidden |= hidden_linked_fields(definitions, source_values, {key: 'hidden' for key in hidden})
    hidden.update(field['component_key'] for field in definitions if field.get('props', {}).get('linkage_controlled') and
                  not any(field['component_key'] in rule.get('show_field_keys', []) for controller in definitions
                          for rule in controller.get('props', {}).get('option_visibility', [])))
    source_fields = {field['component_key']: field for row in source_form if row.get('type') == 'row'
                     for field in row.get('children', []) if field['component_key'] not in hidden}
    values, skipped = [], []
    for row in target:
        for field in row.get('children', []):
            previous = source_fields.get(field['component_key'])
            if field.get('component_permission') not in ('required', 'optional'):
                continue
            if field['type'] not in COPY_TYPES:
                skipped.append(field['component_name'])
                continue
            if previous and previous['type'] == field['type']:
                value = source_values.get(field['component_key'])
                if value is not None and value != '':
                    values.append({'key': field['component_key'], 'name': field['component_name'], 'value': value})
    return {'fields': values, 'skipped': skipped, 'source': {'id': str(ticket.id), 'title': ticket.title, 'sn': ticket.sn}}
