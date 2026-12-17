import json
from django.test import TestCase, RequestFactory
from apps.account.models import Tenant, User
from apps.workflow.models import Record as Workflow, Version, BasicInfo
from apps.ticket.models import Record as Ticket, User as TicketUser
from service.ticket.ticket_base_service import ticket_base_service_ins


class PendingWorkflowCountsTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Counts')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='User', email='user@counts.test')
        self.other = User.objects.create(tenant_id=self.tenant.id, name='Other', email='other@counts.test')
        self.workflows = []
        for name, count in [('A', 3), ('B', 2)]:
            workflow = Workflow.objects.create(tenant_id=self.tenant.id)
            version = Version.objects.create(tenant_id=self.tenant.id, workflow=workflow, name='v1', type='default')
            BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=workflow, version=version, name=name, description='')
            self.workflows.append(workflow)
            for index in range(count):
                ticket = Ticket.objects.create(tenant_id=self.tenant.id, workflow=workflow, workflow_version=version,
                    creator_id=self.other.id, title=f'Match {name} {index}', act_state='on_going')
                TicketUser.objects.create(tenant_id=self.tenant.id, ticket=ticket, user=self.user, as_assignee=True)
                if index == 0:
                    TicketUser.objects.create(tenant_id=self.tenant.id, ticket=ticket, user=self.user, as_assignee=True)
        foreign_ticket = Ticket.objects.create(tenant_id=self.tenant.id, workflow=self.workflows[0], workflow_version=version,
            creator_id=self.other.id, title='Not my pending', act_state='on_going')
        TicketUser.objects.create(tenant_id=self.tenant.id, ticket=foreign_ticket, user=self.other, as_assignee=True)

    def query(self, **options):
        return ticket_base_service_ins.get_ticket_list(tenant_id=self.tenant.id, user_id=str(self.user.id),
            category='duty', app_name='loonflow', **options)

    def test_counts_cover_all_pages_are_distinct_and_ignore_selected_workflow(self):
        result = self.query(per_page=1, workflow_ids=str(self.workflows[0].id))
        self.assertEqual(result['paginator_info']['total'], 3)
        self.assertEqual(len(result['ticket_result_restful_list']), 1)
        self.assertEqual({row['name']: row['pending_count'] for row in result['workflow_counts']}, {'A': 3, 'B': 2})

    def test_counts_follow_other_filters_and_refresh_after_pending_removed(self):
        result = self.query(search_value='Match A')
        self.assertEqual({row['name']: row['pending_count'] for row in result['workflow_counts']}, {'A': 3})
        TicketUser.objects.filter(tenant_id=self.tenant.id, user=self.user, ticket__workflow=self.workflows[0]).update(as_assignee=False)
        result = self.query()
        self.assertEqual({row['name']: row['pending_count'] for row in result['workflow_counts']}, {'B': 2})
        self.assertEqual(self.query(creator_id=str(self.user.id))['workflow_counts'], [])

    def test_list_endpoint_returns_counts_beyond_current_page(self):
        from apps.ticket.views import TicketListView
        request = RequestFactory().get('/api/v1.0/tickets', {'category': 'duty', 'per_page': '1'},
            HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id), HTTP_APPNAME='loonflow')
        result = json.loads(TicketListView.as_view()(request).content)
        self.assertEqual(result['code'], 0)
        self.assertEqual(result['data']['total'], 5)
        self.assertEqual({row['name']: row['pending_count'] for row in result['data']['workflow_counts']}, {'A': 3, 'B': 2})
