import json
from django.core.exceptions import ValidationError, ObjectDoesNotExist
from django.utils import timezone
from apps.loon_base_view import BaseView
from apps.ticket.models import Record
from apps.ticket.sla_models import TicketSLA, TicketHold
from apps.ticket.timing_models import TicketNodeVisit
from service.format_response import api_response
from service.exception.custom_common_exception import CustomCommonException
from service.permission.menu_permission import has_permission
from service.ticket.sla_catalog import services, service_dict, save_service


class SLAServiceView(BaseView):
    def get(self, request):
        try:
            tenant, user = request.META['HTTP_TENANTID'], request.META['HTTP_USERID']
            if not has_permission(tenant, user, 'setting_sla'):
                raise CustomCommonException('没有SLA服务目录管理权限')
            rows = services(tenant)
            return api_response(0, '', {'items': [service_dict(row) for row in sorted(rows, key=lambda row: row.code)]})
        except (CustomCommonException, ValidationError, ValueError, TypeError) as exc:
            return api_response(-1, str(exc), {})

    def post(self, request):
        try:
            tenant, user = request.META['HTTP_TENANTID'], request.META['HTTP_USERID']
            if not has_permission(tenant, user, 'setting_sla'):
                raise CustomCommonException('没有SLA服务目录管理权限')
            row = save_service(tenant, user, json.loads(request.body))
            return api_response(0, '', {'id': str(row.id), 'revision': row.revision})
        except (CustomCommonException, ValidationError, ObjectDoesNotExist, ValueError, TypeError, AttributeError, KeyError) as exc:
            return api_response(-1, str(exc), {})


class TicketSLAView(BaseView):
    def get(self, request, ticket_id):
        from service.ticket.ticket_base_service import ticket_base_service_ins as tickets
        from service.ticket.ticket_search import own_nodes
        try:
            tenant, user = request.META['HTTP_TENANTID'], request.META['HTTP_USERID']
            if not tickets.ticket_view_permission_check(tenant, ticket_id, user):
                raise CustomCommonException('没有此工单查看权限')
            ticket = Record.objects.get(tenant_id=tenant, id=ticket_id)
            sla = TicketSLA.objects.filter(tenant_id=tenant, ticket_id=ticket.id).first()
            visits = list(TicketNodeVisit.objects.filter(tenant_id=tenant, ticket_id=ticket.id, left_at__isnull=True))
            holds = list(TicketHold.objects.filter(tenant_id=tenant, ticket_id=ticket.id).order_by('-started_at'))
            can_admin = tickets.ticket_admin_permission_check(tenant, ticket.id, str(user)) if visits else False
            own = set(own_nodes(tenant, user).filter(ticket_id=ticket.id).values_list('node_id', flat=True))
            snapshot = sla.snapshot if sla and sla.binding == 'bound' else {}
            actions = []
            from service.ticket.sla import node_hold_permissions
            for visit in visits:
                if ticket.act_state in ('finished', 'closed', 'force_closed'):
                    continue
                if visit.node_type not in ('normal', 'common') or not (can_admin or visit.node_id in own):
                    continue
                active = next((hold for hold in holds if hold.visit_id == visit.id and hold.ended_at is None), None)
                permissions = node_hold_permissions(tenant, ticket, visit.node_id)
                if active or (permissions['allowed'] and snapshot.get('pause_reasons')):
                    actions.append({'visit_id': str(visit.id), 'node_name': visit.node_name, 'held': bool(active),
                        'allow_whole_hold': permissions['whole']})
            return api_response(0, '', {'binding': sla.binding if sla else 'pending', 'message': sla.error if sla else '草稿尚未启动SLA；已提交工单等待后台匹配与计算。',
                'service': {key: snapshot.get(key) for key in ['name', 'code', 'revision', 'policy', 'pause_reasons', 'allow_ticket_hold']} if snapshot else None,
                'accepted_at': sla.accepted_at if sla else None, 'calculated_at': sla.calculated_at if sla else None,
                'error': sla.error if sla and sla.binding == 'bound' else '',
                'metrics': list(sla.metrics.order_by('scope', 'category').values()) if sla else [], 'actions': actions,
                'holds': [{'id': str(hold.id), 'node_name': next((visit.node_name for visit in visits if visit.id == hold.visit_id), ''),
                    'reason': hold.reason, 'scope': hold.scope, 'started_at': hold.started_at, 'ended_at': hold.ended_at,
                    'expected_resume_at': hold.expected_resume_at, 'note': hold.note} for hold in holds]})
        except (CustomCommonException, ValidationError, ObjectDoesNotExist, ValueError, TypeError) as exc:
            return api_response(-1, str(exc), {})

    def post(self, request, ticket_id):
        try:
            from service.ticket.sla import change_hold
            hold = change_hold(request.META['HTTP_TENANTID'], request.META['HTTP_USERID'], ticket_id, json.loads(request.body))
            return api_response(0, '', {'id': str(hold.id)})
        except (CustomCommonException, ValidationError, ObjectDoesNotExist, ValueError, TypeError, AttributeError) as exc:
            return api_response(-1, str(exc), {})


class SLADashboardView(BaseView):
    def get(self, request):
        from service.ticket.sla_dashboard import dashboard
        try:
            result = dashboard(request.META['HTTP_TENANTID'], request.META['HTTP_USERID'],
                request.META.get('HTTP_APPNAME', ''), request.GET)
            return api_response(0, '', result)
        except (CustomCommonException, ValidationError, ObjectDoesNotExist, ValueError, TypeError) as exc:
            return api_response(-1, str(exc), {})
