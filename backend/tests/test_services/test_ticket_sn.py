from datetime import date
from unittest.mock import patch
from django.test import TestCase
from django.db import IntegrityError, transaction
from apps.account.models import Tenant, User
from apps.workflow.models import Record as Workflow, Version, BasicInfo
from apps.ticket.models import Record, SnSequence
from service.ticket.ticket_sn import validate_prefix
from service.exception.custom_common_exception import CustomCommonException


class TicketSnTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='SN tests')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='Applicant', email='sn@example.com')
        self.flow = Workflow.objects.create(tenant_id=self.tenant.id)
        self.version = Version.objects.create(tenant_id=self.tenant.id, workflow=self.flow, name='v1', type='default')
        self.basic = BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version, name='服务申请', sn_prefix='SR-')
        self.day = patch('service.ticket.ticket_sn.timezone.localdate', return_value=date(2026, 12, 1)).start()
        self.addCleanup(patch.stopall)

    def create(self, **kwargs):
        return Record.objects.create(tenant_id=self.tenant.id, creator_id=self.user.id, workflow=self.flow, workflow_version=self.version, title='申请', act_state='in_draft', **kwargs)

    def test_sn_is_assigned_to_drafts_and_is_immutable_across_updates(self):
        first, second = self.create(), self.create()
        self.assertEqual(first.sn, 'SR-202612010001')
        self.assertEqual(second.sn, 'SR-202612010002')
        first.title = 'Updated'; first.save(update_fields=['title']); first.refresh_from_db()
        self.assertEqual(first.sn, 'SR-202612010001')
        self.basic.sn_prefix = 'SR_'; self.basic.save()
        self.assertEqual(self.create().sn, 'SR_202612010001')
        first.refresh_from_db(); self.assertEqual(first.sn, 'SR-202612010001')

    def test_shared_prefix_does_not_collide_across_workflows_or_tenants(self):
        first = self.create()
        tenant = Tenant.objects.create(name='Other')
        flow = Workflow.objects.create(tenant_id=tenant.id)
        version = Version.objects.create(tenant_id=tenant.id, workflow=flow, name='v1', type='default')
        BasicInfo.objects.create(tenant_id=tenant.id, workflow=flow, version=version, name='资源', sn_prefix='SR-')
        other = Record.objects.create(tenant_id=tenant.id, workflow=flow, workflow_version=version, title='资源')
        self.assertEqual(other.sn, 'SR-202612010002')
        self.assertNotEqual(first.sn, other.sn)

    def test_daily_reset_exhaustion_and_database_uniqueness(self):
        first = self.create()
        with self.assertRaises(IntegrityError):
            with transaction.atomic(): self.create(sn=first.sn)
        SnSequence.objects.filter(prefix='SR-', day=date(2026, 12, 1)).update(last_value=9998)
        self.assertEqual(self.create().sn, 'SR-202612019999')
        with self.assertRaises(CustomCommonException): self.create()
        self.day.return_value = date(2026, 12, 2)
        self.assertEqual(self.create().sn, 'SR-202612020001')

    def test_delete_does_not_reuse_numbers_and_failed_transaction_rolls_back(self):
        self.create().delete()
        self.assertEqual(self.create().sn, 'SR-202612010002')
        with self.assertRaises(RuntimeError):
            with transaction.atomic():
                self.create(); raise RuntimeError('rollback')
        self.assertEqual(self.create().sn, 'SR-202612010003')

    def test_keyword_and_exact_sn_search_respect_ticket_scope(self):
        from service.ticket.ticket_base_service import ticket_base_service_ins as tickets
        ticket = self.create()
        with patch('service.workflow.workflow_permission_service.workflow_permission_service_ins.get_workflow_id_list_by_permission', return_value=[str(self.flow.id)]):
            result = tickets.get_ticket_list(tenant_id=str(self.tenant.id), search_value=ticket.sn, user_id=str(self.user.id), category='owner', app_name='loonflow')
            self.assertEqual([row['sn'] for row in result['ticket_result_restful_list']], [ticket.sn])
            result = tickets.get_ticket_list(tenant_id=str(self.tenant.id), sn=ticket.sn, user_id=str(self.user.id), category='owner', app_name='loonflow')
            self.assertEqual(result['paginator_info']['total'], 1)
            outsider = User.objects.create(tenant_id=self.tenant.id, name='Other', email='other.sn@example.com')
            result = tickets.get_ticket_list(tenant_id=str(self.tenant.id), sn=ticket.sn, user_id=str(outsider.id), category='owner', app_name='loonflow')
            self.assertEqual(result['paginator_info']['total'], 0)

    def test_prefix_validation(self):
        for prefix in ('SR-', 'SR_', 'INC', 'A' * 20): self.assertEqual(validate_prefix(prefix), prefix)
        for prefix in ('', 'A B', '<SR>', 'A' * 21):
            with self.assertRaises(CustomCommonException): validate_prefix(prefix)
