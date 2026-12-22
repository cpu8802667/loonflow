import json
from django.db import transaction
from apps.loon_base_view import BaseView
from apps.ticket.models import Record, ChildTicketBatch, Node, User as TicketUser
from apps.account.models import User
from apps.workflow.models import BasicInfo
from service.format_response import api_response
from service.ticket.ticket_base_service import ticket_base_service_ins as tickets
from service.ticket.child_tickets import schedule
from service.exception.custom_common_exception import CustomCommonException
from service.workflow.workflow_permission_service import workflow_permission_service_ins

def visible_child(tenant, user, child_id):
    if not child_id:
        return None
    try:
        return str(child_id) if tickets.ticket_view_permission_check(tenant, child_id, user) else None
    except CustomCommonException:
        return None

class TicketChildTasksView(BaseView):
    def get(self, request, ticket_id):
        tenant, user = request.META['HTTP_TENANTID'], request.META['HTTP_USERID']
        try:
            if not tickets.ticket_view_permission_check(tenant, ticket_id, user):
                raise CustomCommonException('没有工单查看权限')
            ticket = Record.objects.get(tenant_id=tenant, id=ticket_id)
            workflow_permission_service_ins.app_workflow_permission_check(tenant, ticket.workflow_id, ticket.workflow_version_id, request.META.get('HTTP_APPNAME'))
            batches = ChildTicketBatch.objects.filter(tenant_id=tenant, parent=ticket).select_related('node').order_by('-created_at')[:20]
            result = []
            for batch in batches:
                tasks = []
                for task in batch.tasks.select_related('child').all():
                    child_id = visible_child(tenant, user, task.child_id)
                    pending = User.objects.none()
                    current_nodes = []
                    if child_id:
                        pending = User.objects.filter(tenant_id=tenant, id__in=TicketUser.objects.filter(tenant_id=tenant, ticket_id=child_id, as_assignee=True).values('user_id')).order_by('name', 'id')
                        current_nodes = list(Node.objects.filter(tenant_id=tenant, ticket_id=child_id, is_active=True).values_list('node__name', flat=True))
                    version_id = task.child.workflow_version_id if child_id else task.payload.get('version_id')
                    info = BasicInfo.objects.filter(tenant_id=tenant, version_id=version_id).first() if version_id else None
                    tasks.append({'key': task.task_key, 'name': task.name, 'state': task.state, 'error': task.error,
                        'ticket_id': child_id, 'sn': task.child.sn if child_id else '', 'title': task.child.title if child_id else '',
                        'workflow_name': info.name if info else task.payload.get('workflow_name', ''),
                        'current_nodes': current_nodes, 'pending_count': pending.count(),
                        'pending_people': [{'name': p.name, 'alias': p.alias, 'email': p.email, 'phone': p.phone} for p in pending[:3]]})
                result.append({'id': str(batch.id), 'node_id': str(batch.node_id), 'node_name': batch.node.name, 'active': batch.active,
                    'state': batch.state, 'error': batch.error, 'tasks': tasks})
            parent_id = None
            parent_info = None
            if ticket.parent_ticket_id:
                try:
                    if tickets.ticket_view_permission_check(tenant, ticket.parent_ticket_id, user):
                        parent_id = str(ticket.parent_ticket_id)
                        parent = Record.objects.get(tenant_id=tenant, id=parent_id)
                        info = BasicInfo.objects.filter(tenant_id=tenant, version_id=parent.workflow_version_id).first()
                        parent_info = {'id': parent_id, 'sn': parent.sn, 'title': parent.title, 'workflow_name': info.name if info else '',
                            'state': parent.act_state, 'created_at': parent.created_at.isoformat(),
                            'current_nodes': list(Node.objects.filter(tenant_id=tenant, ticket=parent, is_active=True).values_list('node__name', flat=True))}
                except (CustomCommonException, Record.DoesNotExist):
                    parent_id = None
                    pass
            return api_response(0, '', {'batches': result, 'parent_id': parent_id, 'parent_info': parent_info, 'can_retry': tickets.ticket_admin_permission_check(tenant, ticket_id, user)})
        except (CustomCommonException, Record.DoesNotExist) as exc:
            return api_response(-1, str(exc), {})

    def post(self, request, ticket_id):
        tenant, user = request.META['HTTP_TENANTID'], request.META['HTTP_USERID']
        try:
            if not tickets.ticket_admin_permission_check(tenant, ticket_id, user):
                raise CustomCommonException('没有工单干预权限')
            with transaction.atomic():
                ticket = Record.objects.select_for_update().get(tenant_id=tenant, id=ticket_id)
                workflow_permission_service_ins.app_workflow_permission_check(tenant, ticket.workflow_id, ticket.workflow_version_id, request.META.get('HTTP_APPNAME'))
                batch = ChildTicketBatch.objects.filter(tenant_id=tenant, parent_id=ticket_id, active=True, id=json.loads(request.body).get('batch_id')).first()
                if not batch:
                    raise CustomCommonException('等待批次已失效')
                batch.tasks.filter(state='failed').update(state='pending', error='')
                schedule(tenant, ticket_id)
            return api_response(0, '', {})
        except (CustomCommonException, ValueError, Record.DoesNotExist) as exc:
            return api_response(-1, str(exc), {})
