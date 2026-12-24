from datetime import timedelta
from unittest.mock import patch
import json
from django.test import TestCase, RequestFactory
from django.utils import timezone
from apps.account.models import Tenant, User, LeaveTakeover, LeaveTakeoverAudit
from apps.ticket.models import Record, Node, User as TicketUser
from apps.workflow.models import Record as Workflow, Version, Node as WorkflowNode
from apps.account.leave_views import LeaveTakeoverView
from service.account import leave_takeover as service
from service.exception.custom_common_exception import CustomCommonException


class LeaveTakeoverTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Leave tests')
        self.users = [User.objects.create(tenant_id=self.tenant.id, name=name, email=name + '@example.com', type='normal') for name in ('source', 'delegate', 'other')]
        self.source, self.target, self.other = self.users
        self.cache = patch.object(service, 'redis_client', side_effect=ConnectionError('offline')).start()
        self.addCleanup(patch.stopall)
        flow = Workflow.objects.create(tenant_id=self.tenant.id)
        version = Version.objects.create(tenant_id=self.tenant.id, workflow=flow, name='v1', type='default')
        self.node = WorkflowNode.objects.create(tenant_id=self.tenant.id, workflow=flow, version=version, type='normal', name='审批', props={}, layout={})
        self.ticket = Record.objects.create(tenant_id=self.tenant.id, creator_id=self.source.id, workflow=flow, workflow_version=version, title='资源', act_state='on-going')
        self.entry = Node.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, node=self.node, assignee_type='users', assignee=str(self.source.id), all_assignee_result={str(self.source.id): {}})
        TicketUser.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, user=self.source, as_assignee=True, assignee_node_ids=str(self.node.id))

    def data(self, **changes):
        now = timezone.now()
        return {'delegate_id': str(self.target.id), 'starts_at': (now - timedelta(minutes=1)).isoformat(), 'ends_at': (now + timedelta(hours=3)).isoformat(), **changes}

    def save(self, data=None, user=None):
        user = user or self.source
        return service.save(self.tenant.id, user.id, user.id, data or self.data())

    def test_validation_and_overlapping_chain(self):
        for data in [self.data(delegate_id=str(self.source.id)), self.data(ends_at=(timezone.now() + timedelta(minutes=30)).isoformat()), self.data(ends_at=(timezone.now() + timedelta(days=8)).isoformat())]:
            with self.assertRaises(CustomCommonException): self.save(data)
        self.save()
        with self.assertRaises(CustomCommonException): self.save(self.data(delegate_id=str(self.other.id)), self.target)
        with self.assertRaises(CustomCommonException): self.save(self.data(delegate_id=str(self.source.id)), self.other)

    def test_redis_fallback_assignment_deduplication_and_cancel(self):
        self.save()
        ids, results, origins = service.replace_ids(self.tenant.id, [str(self.source.id), str(self.target.id)], {str(self.source.id): {}, str(self.target.id): {}})
        self.assertEqual(ids, [str(self.target.id)])
        self.assertEqual(set(results), {str(self.target.id)})
        self.assertEqual(origins[str(self.source.id)], str(self.target.id))
        service.cancel(self.tenant.id, self.source.id, self.source.id)
        self.assertEqual(service.resolve(self.tenant.id, [self.source.id]), {})
        self.assertEqual(LeaveTakeoverAudit.objects.count(), 2)

    def test_only_active_window_and_active_delegate(self):
        self.save(self.data(starts_at=(timezone.now() + timedelta(hours=2)).isoformat(), ends_at=(timezone.now() + timedelta(hours=5)).isoformat()))
        self.assertEqual(service.resolve(self.tenant.id, [self.source.id]), {})
        row = self.save(); row.ends_at = timezone.now() - timedelta(seconds=1); row.save()
        self.assertEqual(service.resolve(self.tenant.id, [self.source.id]), {})
        self.save(); self.target.is_active = False; self.target.save()
        self.assertEqual(service.resolve(self.tenant.id, [self.source.id]), {})

    def test_redis_hit_and_scheduled_transfer_are_time_bounded(self):
        now = timezone.now()
        cached = json.dumps({'delegate': str(self.target.id), 'start': (now - timedelta(hours=1)).timestamp(), 'end': (now + timedelta(hours=1)).timestamp()}).encode()
        with patch.object(service, 'redis_client') as client:
            client.return_value.mget.return_value = [cached]
            self.assertEqual(service.resolve(self.tenant.id, [self.source.id]), {str(self.source.id): str(self.target.id)})
        with patch('tasks.leave_takeover_start.apply_async') as enqueue:
            with self.captureOnCommitCallbacks(execute=True):
                row = self.save(self.data(starts_at=(now + timedelta(hours=2)).isoformat(), ends_at=(now + timedelta(hours=5)).isoformat(), transfer_existing=True))
            self.assertEqual(enqueue.call_args.kwargs['args'][2], str(row.revision))
            self.assertEqual(enqueue.call_args.kwargs['eta'], row.starts_at)

    def test_new_assignment_and_existing_transfer_keep_memberships_consistent(self):
        row = self.save(self.data(transfer_existing=True))
        self.entry.refresh_from_db()
        self.assertEqual(self.entry.assignee, str(self.target.id))
        self.assertFalse(TicketUser.objects.get(ticket=self.ticket, user=self.source).as_assignee)
        self.assertTrue(TicketUser.objects.get(ticket=self.ticket, user=self.target).as_assignee)
        from service.ticket.ticket_flow_history_service import ticket_flow_history_service_ins
        from apps.ticket.models import FlowHistory
        history_id = ticket_flow_history_service_ins.add_ticket_flow_history(self.tenant.id, self.target.id, self.ticket.id, 'accept', None, '', 'user', str(self.target.id), self.node.id, {})
        self.assertEqual(FlowHistory.objects.get(id=history_id).label['leave_origins'][str(self.source.id)], str(self.target.id))
        self.assertEqual(service.transfer(self.tenant.id, self.source.id, row.revision, self.source.id), 0)
        service.cancel(self.tenant.id, self.source.id, self.source.id)
        self.entry.refresh_from_db(); self.assertEqual(self.entry.assignee, str(self.target.id))
        self.save()
        info = {'node_id': str(self.node.id), 'target_assignee_type': 'users', 'target_assignee_list': [str(self.source.id)], 'all_assignee_result': {}}
        service.apply_nodes(self.tenant.id, [info])
        self.assertEqual(info['target_assignee_list'], [str(self.target.id)])
        self.assertEqual(info['label']['leave_origins'][str(self.source.id)], str(self.target.id))

    def test_default_does_not_move_existing_and_cancelled_schedule_is_ignored(self):
        row = self.save()
        self.entry.refresh_from_db(); self.assertEqual(self.entry.assignee, str(self.source.id))
        revision = row.revision
        service.cancel(self.tenant.id, self.source.id, self.source.id)
        self.assertEqual(service.transfer(self.tenant.id, self.source.id, revision, self.source.id), 0)

    def test_cannot_configure_other_user_or_cross_tenant_delegate(self):
        tenant = Tenant.objects.create(name='Other')
        outsider = User.objects.create(tenant_id=tenant.id, name='Outside', email='outside@example.com')
        with self.assertRaises(CustomCommonException): self.save(self.data(delegate_id=str(outsider.id)))
        request = RequestFactory().post('/api/v1.0/accounts/users/other/leave_takeover', data=json.dumps(self.data()), content_type='application/json')
        request.META.update(HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.source.id), HTTP_APPNAME='loonflow')
        response = LeaveTakeoverView.as_view()(request, user_id=str(self.other.id))
        self.assertEqual(json.loads(response.content)['code'], -1)
        self.assertEqual(LeaveTakeover.objects.count(), 0)

    def test_departure_handover(self):
        from apps.manage.models import IdentitySource,IdentityLink
        from service.manage.organization import handover,departures
        source=IdentitySource.objects.create(tenant_id=self.tenant.pk,kind='ad')
        IdentityLink.objects.create(source=source,user=self.source,subject='a',blocked=True)
        self.source.is_active=False
        self.source.save()
        self.assertEqual(departures(source)[0]['pending'],1)
        result=handover(source,self.other.id,self.source.pk,self.target.email)
        self.assertEqual(result,dict(moved=1,remaining=0))
        self.assertEqual(handover(source,self.other.id,self.source.pk,self.target.email)['moved'],0)
        self.assertTrue(LeaveTakeoverAudit.objects.filter(operation='departure').exists())
        self.assertFalse(LeaveTakeover.objects.exists())
