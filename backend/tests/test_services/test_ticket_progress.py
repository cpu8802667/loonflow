import json
import uuid
from datetime import timedelta
from django.utils import timezone
from unittest.mock import patch

from django.test import TestCase, RequestFactory
from apps.account.models import User
from apps.workflow.models import Record as Workflow, Version, Node, Edge, Component
from apps.ticket.models import Record, Node as TicketNode, FlowHistory
from apps.ticket.views import TicketFlowStepsView
from service.ticket.ticket_progress_service import get_ticket_flow_steps, get_creation_flow_steps


class TicketProgressTests(TestCase):
    def setUp(self):
        self.tenant = uuid.uuid4()
        self.workflow = Workflow.objects.create(tenant_id=self.tenant)
        self.version = Version.objects.create(tenant_id=self.tenant, workflow=self.workflow, name='v1')
        self.scope = dict(tenant_id=self.tenant, workflow=self.workflow, version=self.version)
        self.user = User.objects.create(tenant_id=self.tenant, email='local@example.com', name='Local', phone='123')
        self.ticket = Record.objects.create(tenant_id=self.tenant, workflow=self.workflow,
                                            workflow_version=self.version, creator_id=self.user.id, act_state='on_going')
        Component.objects.create(**self.scope, component_key='title', type='text', parent_component=None, layout={}, props={})
        self.start = self.node('Start', 'start')
        self.review = self.node('Review')
        self.future = self.node('Future')
        self.edge(self.start, self.review)
        self.edge(self.review, self.future)

    def node(self, name, kind='normal', permissions=None, **props):
        return Node.objects.create(**self.scope, name=name, type=kind, layout={},
            props=dict(field_permissions={'title': 'readonly'} if permissions is None else permissions, **props))

    def edge(self, source, target, kind='agree'):
        return Edge.objects.create(**self.scope, source_node=source, target_node=target, type=kind, props={}, layout={})

    def history(self, node, user=None, action='agree'):
        timestamp = timezone.now() + timedelta(seconds=FlowHistory.objects.count())
        record = FlowHistory.objects.create(tenant_id=self.tenant, ticket=self.ticket, node=node,
            processor_type='user', processor=str((user or self.user).id), action_type=action)
        FlowHistory.objects.filter(id=record.id).update(created_at=timestamp)
        return record

    def steps(self):
        return get_ticket_flow_steps(self.tenant, self.ticket.id)

    def test_actual_history_and_current_not_index_inferred(self):
        self.history(self.start)
        TicketNode.objects.create(tenant_id=self.tenant, ticket=self.ticket, node=self.future,
                                 assignee_type='users', assignee=str(self.user.id), all_assignee_result={})
        self.assertEqual([s['status'] for s in self.steps()], ['visited', 'pending', 'current'])

    def test_hide_explicit_permissions_but_keep_unconfigured_node(self):
        self.review.props['field_permissions'] = {'title': 'hidden'}
        self.review.save()
        self.future.props['field_permissions'] = {}
        self.future.save()
        self.assertEqual([s['name'] for s in self.steps()], ['Start', 'Future'])

    def test_deleted_field_permission_does_not_hide_unconfigured_fields(self):
        self.review.props['field_permissions'] = {'deleted_field': 'readonly'}
        self.review.save()
        self.assertIn('Review', [s['name'] for s in self.steps()])

    def test_externaldata_default_visible(self):
        Component.objects.create(**self.scope, component_key='remote', type='externaldata', parent_component=None, layout={}, props={})
        self.review.props['field_permissions'] = {'title': 'hidden'}
        self.review.save()
        self.assertIn('Review', [s['name'] for s in self.steps()])

    def test_rejected_loops_and_parallel_current_nodes(self):
        self.edge(self.future, self.start, 'reject')
        self.edge(self.review, self.start)
        for node in [self.review, self.future]:
            TicketNode.objects.create(tenant_id=self.tenant, ticket=self.ticket, node=node, all_assignee_result={})
        self.assertEqual(len(self.steps()), 3)
        self.assertEqual(sum(s['status'] == 'current' for s in self.steps()), 2)

    def test_top_three_recent_unique_processors_with_contact_details(self):
        people = [self.user] + [User.objects.create(tenant_id=self.tenant, email=f'{i}@example.com', name=str(i), phone=str(i)) for i in range(3)]
        for person in people:
            self.history(self.review, person)
        self.history(self.review, people[-1])
        step = next(s for s in self.steps() if s['id'] == str(self.review.id))
        self.assertEqual(step['processor_count'], 4)
        self.assertEqual([p['id'] for p in step['processors']], [str(p.id) for p in reversed(people[1:])])
        self.assertEqual(step['processors'][0]['phone'], '2')

    def test_version_and_tenant_isolation(self):
        other = Version.objects.create(tenant_id=self.tenant, workflow=self.workflow, name='v2')
        Node.objects.create(tenant_id=self.tenant, workflow=self.workflow, version=other, name='New version', props={'field_permissions':{'title':'readonly'}}, layout={})
        foreign = User.objects.create(tenant_id=uuid.uuid4(), email='foreign@example.com', name='Foreign')
        self.history(self.start, foreign)
        self.assertEqual(len(self.steps()), 3)
        self.assertEqual(self.steps()[0]['processors'], [])
        with self.assertRaises(Record.DoesNotExist):
            get_ticket_flow_steps(uuid.uuid4(), self.ticket.id)

    def test_future_static_candidates_and_no_external_calls(self):
        self.review.props.update(assignee_type='users', assignee=str(self.user.id))
        self.review.save()
        self.future.props.update(assignee_type='external', assignee='https://example.invalid')
        self.future.save()
        steps = self.steps()
        self.assertEqual(steps[1]['assignee_source'], 'configured')
        self.assertEqual(steps[1]['processors'][0]['email'], 'local@example.com')
        self.assertEqual(steps[2]['processors'], [])

    def test_view_permission_denied_before_contact_lookup(self):
        request = RequestFactory().get('/')
        request.META.update(HTTP_TENANTID=str(self.tenant), HTTP_USERID=str(self.user.id))
        with patch('apps.ticket.views.account_base_service_ins.app_ticket_permission_check'), \
             patch('apps.ticket.views.ticket_base_service_ins.ticket_view_permission_check', return_value=False), \
             patch('service.ticket.ticket_progress_service.get_ticket_flow_steps') as load:
            response = TicketFlowStepsView.as_view()(request, ticket_id=str(self.ticket.id))
        self.assertEqual(json.loads(response.content)['code'], -1)
        load.assert_not_called()



    def test_join_follows_both_parallel_branches(self):
        branch = self.node('Long branch')
        end = self.node('End', 'end')
        self.edge(self.start, branch)
        self.edge(branch, self.future)
        self.edge(self.review, end)
        self.edge(self.future, end)
        steps = self.steps()
        self.assertEqual(steps[0]['name'], 'Start')
        self.assertEqual(steps[-1]['name'], 'End')

    def test_all_hidden_returns_empty(self):
        Node.objects.filter(**self.scope).update(props={'field_permissions': {'title':'hidden'}})
        self.assertEqual(self.steps(), [])

    def test_authorized_view_returns_steps(self):
        request = RequestFactory().get('/')
        request.META.update(HTTP_TENANTID=str(self.tenant), HTTP_USERID=str(self.user.id))
        with patch('apps.ticket.views.account_base_service_ins.app_ticket_permission_check'), \
             patch('apps.ticket.views.ticket_base_service_ins.ticket_view_permission_check', return_value=True):
            response = TicketFlowStepsView.as_view()(request, ticket_id=str(self.ticket.id))
        result = json.loads(response.content)
        self.assertEqual(result['code'], 0)
        self.assertEqual(len(result['data']['steps']), 3)

    def test_unconfigured_end_is_shown_as_current_for_finished_ticket(self):
        end = self.node('End', 'end', permissions={})
        self.edge(self.future, end)
        self.ticket.act_state = 'finished'
        self.ticket.save()
        TicketNode.objects.create(tenant_id=self.tenant, ticket=self.ticket, node=end, all_assignee_result={})
        step = next(s for s in self.steps() if s['id'] == str(end.id))
        self.assertEqual(step['status'], 'current')

    def test_unvisited_unconfigured_node_stays_pending(self):
        self.future.props['field_permissions'] = {}
        self.future.save()
        step = next(s for s in self.steps() if s['id'] == str(self.future.id))
        self.assertEqual(step['status'], 'pending')


    def test_creation_preview_keeps_future_nodes_and_hides_explicitly_hidden_nodes(self):
        self.node('Hidden', permissions={'title': 'hidden'})
        steps = get_creation_flow_steps(self.tenant, self.workflow.id, self.version.id, self.user.id)
        self.assertEqual([step['name'] for step in steps], ['Start', 'Review', 'Future'])
        self.assertEqual([step['status'] for step in steps], ['current', 'pending', 'pending'])
        self.assertEqual(steps[0]['processors'][0]['email'], self.user.email)


    def test_related_non_admin_can_view_with_string_user_id(self):
        from apps.ticket.models import User as TicketUser
        from service.ticket.ticket_base_service import ticket_base_service_ins
        TicketUser.objects.create(tenant_id=self.tenant, ticket=self.ticket, user=self.user, as_assignee=True)
        with patch('service.ticket.ticket_base_service.workflow_permission_service_ins.user_workflow_permission_check', return_value=False):
            self.assertTrue(ticket_base_service_ins.ticket_view_permission_check(str(self.tenant), str(self.ticket.id), str(self.user.id)))
            self.assertTrue(ticket_base_service_ins.ticket_view_permission_check(self.tenant, self.ticket.id, self.user.id))

    def test_unrelated_non_admin_still_cannot_view(self):
        from service.ticket.ticket_base_service import ticket_base_service_ins
        with patch('service.ticket.ticket_base_service.workflow_permission_service_ins.user_workflow_permission_check', return_value=False):
            self.assertFalse(ticket_base_service_ins.ticket_view_permission_check(str(self.tenant), str(self.ticket.id), str(self.user.id)))


    def test_save_draft_is_incomplete_persistent_and_does_not_advance(self):
        from service.ticket.ticket_base_service import ticket_base_service_ins
        from service.exception.custom_common_exception import CustomCommonException
        from apps.ticket.models import User as TicketParticipant
        self.start.props = {'field_permissions': {'title': 'required'}}
        self.start.save()
        with patch('service.ticket.ticket_base_service.workflow_base_service_ins.get_workflow_version_id_by_name', return_value=self.version.id), \
             patch('service.ticket.ticket_base_service.workflow_permission_service_ins.app_workflow_permission_check'):
            draft_id = ticket_base_service_ins.save_ticket_draft(str(self.tenant), 'loonflow', str(self.user.id), {'workflow_id': str(self.workflow.id), 'fields': {}})
            draft = Record.objects.get(id=draft_id)
            self.assertEqual(draft.act_state, 'in_draft')
            self.assertEqual(TicketNode.objects.get(ticket=draft).node_id, self.start.id)
            self.assertTrue(TicketParticipant.objects.get(ticket=draft).as_assignee)
            self.assertFalse(FlowHistory.objects.filter(ticket=draft).exists())
            ticket_base_service_ins.save_ticket_draft(str(self.tenant), 'loonflow', str(self.user.id), {'ticket_id': draft_id, 'fields': {'title': 'Saved draft'}})
            draft.refresh_from_db()
            self.assertEqual(draft.title, 'Saved draft')
            self.assertEqual(TicketNode.objects.filter(ticket=draft).count(), 1)
            with self.assertRaises(CustomCommonException):
                ticket_base_service_ins.save_ticket_draft(str(self.tenant), 'loonflow', str(uuid.uuid4()), {'ticket_id': draft_id, 'fields': {}})
            draft.act_state = 'on-going'
            draft.save()
            with self.assertRaises(CustomCommonException):
                ticket_base_service_ins.save_ticket_draft(str(self.tenant), 'loonflow', str(self.user.id), {'ticket_id': draft_id, 'fields': {}})


    def test_flow_overview_uses_ticket_version_and_stops_clock_when_finished(self):
        from service.ticket.ticket_flow_overview_service import get_ticket_flow_overview
        from apps.workflow.models import BasicInfo, Permission
        BasicInfo.objects.create(**self.scope, name='My workflow')
        Permission.objects.create(**self.scope, permission='admin', target_type='user', target=str(self.user.id))
        TicketNode.objects.create(tenant_id=self.tenant, ticket=self.ticket, node=self.review, all_assignee_result={})
        self.history(self.start)
        overview = get_ticket_flow_overview(self.tenant, self.ticket.id)
        self.assertEqual(overview['workflow_name'], 'My workflow')
        self.assertEqual(overview['current_node_ids'], [str(self.review.id)])
        self.assertEqual(overview['progress'], 33)
        self.assertEqual(overview['administrators'][0]['email'], self.user.email)
        self.assertTrue(all(set(node['props']) == {'overview_lines'} for node in overview['process_schema']['node_info_list']))
        self.ticket.act_state = 'finished'
        self.ticket.save()
        self.history(self.future)
        end = FlowHistory.objects.filter(ticket=self.ticket).latest('created_at').created_at
        Record.objects.filter(id=self.ticket.id).update(updated_at=end + timedelta(days=20))
        final = get_ticket_flow_overview(self.tenant, self.ticket.id)
        self.assertEqual(final['progress'], 100)
        self.assertEqual(final['elapsed_seconds'], max(0, int(end.timestamp() - self.ticket.created_at.timestamp())))

    def test_flow_overview_denies_unrelated_users_before_loading_data(self):
        from apps.ticket.views import TicketFlowOverviewView
        request = RequestFactory().get('/')
        request.META.update(HTTP_TENANTID=str(self.tenant), HTTP_USERID=str(self.user.id))
        with patch('apps.ticket.views.account_base_service_ins.app_ticket_permission_check'), \
             patch('apps.ticket.views.ticket_base_service_ins.ticket_view_permission_check', return_value=False), \
             patch('service.ticket.ticket_flow_overview_service.get_ticket_flow_overview') as load:
            response = TicketFlowOverviewView.as_view()(request, ticket_id=str(self.ticket.id))
        self.assertEqual(json.loads(response.content)['code'], -1)
        load.assert_not_called()


    def test_overview_counts_terminal_node_without_outgoing_history(self):
        from service.ticket.ticket_flow_overview_service import get_ticket_flow_overview
        end = self.node('End', 'end')
        self.edge(self.future, end)
        for node in [self.start, self.review, self.future]:
            self.history(node)
        self.ticket.act_state = 'finished'
        self.ticket.save()
        TicketNode.objects.create(tenant_id=self.tenant, ticket=self.ticket, node=end, all_assignee_result={})
        data = get_ticket_flow_overview(self.tenant, self.ticket.id)
        self.assertEqual(data['completed_nodes'], 4)
        self.assertEqual(data['total_nodes'], 4)
        self.assertEqual(data['progress'], 100)

    def test_overview_deduplicates_revisits_but_counts_repeat_processing(self):
        from service.ticket.ticket_flow_overview_service import get_ticket_flow_overview
        self.history(self.start)
        self.history(self.review, action='reject')
        self.history(self.start)
        self.history(self.review)
        self.history(self.review, action='add_comment')
        TicketNode.objects.create(tenant_id=self.tenant, ticket=self.ticket, node=self.start, all_assignee_result={})
        data = get_ticket_flow_overview(self.tenant, self.ticket.id)
        self.assertEqual(data['completed_nodes'], 2)
        self.assertEqual(data['processing_count'], 4)
        self.assertEqual(data['repeat_count'], 2)
        self.assertEqual(data['progress'], 67)
        node = next(node for node in data['process_schema']['node_info_list'] if node['id'] == str(self.review.id))
        text = ' '.join(node['props']['overview_lines'])
        self.assertIn('Local', text)
        self.assertIn('累计处理：2次', text)
        self.assertIn('重复处理：1次', text)
