from unittest.mock import patch
from django.test import TestCase
from apps.account.models import User, Tenant
from apps.ticket.models import Record, Node, FlowHistory
from apps.workflow.models import Record as Workflow
from apps.ticket.analytics_models import AnalysisReport, Improvement
from service.ticket.demo_seed import seed, MARKER


class DemoSeedTests(TestCase):
    def test_demo_is_idempotent_labeled_and_never_schedules_business_work(self):
        tenant=Tenant.objects.create(name='Demo test')
        owner=User.objects.create(tenant_id=tenant.id,type='admin',name='Local Admin',email='demo-admin@example.invalid')
        with patch('service.ticket.timing.record_event') as record_event, patch('service.ticket.child_tickets.schedule') as schedule:
            result=seed(owner.id)
        self.assertEqual(result['tickets'],43)
        self.assertEqual(result['finished'],37)
        self.assertEqual(result['ongoing'],6)
        self.assertEqual(result['baseline']['count'],6)
        self.assertEqual(result['after']['count'],6)
        self.assertGreater(result['after']['rate'],result['baseline']['rate'])
        self.assertFalse(Workflow.objects.filter(tenant_id=tenant.id,label__demo_set=MARKER,is_active=True).exists())
        self.assertFalse(Node.objects.filter(tenant_id=tenant.id).exists())
        self.assertEqual(AnalysisReport.objects.filter(tenant_id=tenant.id).count(),5)
        self.assertEqual(Improvement.objects.get(tenant_id=tenant.id).state,'act')
        self.assertEqual(Record.objects.filter(tenant_id=tenant.id,parent_ticket__isnull=False).count(),2)
        self.assertFalse(User.objects.filter(tenant_id=tenant.id,email__contains='sla-demo-',is_active=True).exists())
        record_event.assert_not_called();schedule.assert_not_called()
        repeated=seed(owner.id)
        self.assertTrue(repeated['already_seeded'])
        self.assertEqual(Record.objects.filter(tenant_id=tenant.id).count(),43)
