from unittest.mock import patch
from copy import deepcopy
from decimal import Decimal
import json
from django.test import RequestFactory
from apps.ticket.models import User as TicketUser
from apps.ticket.child_views import TicketChildTasksView
from django.test import TestCase
from apps.account.models import Tenant, User, Role, UserRole
from apps.workflow.models import Record as Workflow, Version, Node as WorkflowNode, Edge, Component, BasicInfo
from apps.ticket.models import Record, Node, ChildTicketBatch, ChildTicketTask, FlowHistory
from service.ticket.child_tickets import reconcile, prepare_parent_link, mapped_fields, validate_config
from service.ticket.ticket_base_service import ticket_base_service_ins as tickets
from service.exception.custom_common_exception import CustomCommonException


class ChildTicketTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Child tests')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='Applicant', email='child@example.com', type='admin')
        self.child_flow, self.child_version, self.child_start, self.child_work, self.child_end, self.child_submit = self.workflow('Child', False)
        self.flow, self.version, self.start, self.work, self.end, self.submit = self.workflow('Parent', True)
        self.parent = Record.objects.create(tenant_id=self.tenant.id, creator_id=self.user.id, workflow=self.flow, workflow_version=self.version, title='Application resources', act_state='on_going')
        self.entry = Node.objects.create(tenant_id=self.tenant.id, ticket=self.parent, node=self.work, assignee_type='childticket', all_assignee_result={})
        self.schedule = patch('service.ticket.child_tickets.schedule').start()
        self.addCleanup(patch.stopall)

    def workflow(self, name, child):
        flow = Workflow.objects.create(tenant_id=self.tenant.id)
        version = Version.objects.create(tenant_id=self.tenant.id, workflow=flow, name='v1', type='default')
        common = dict(tenant_id=self.tenant.id, workflow=flow, version=version)
        BasicInfo.objects.create(**common, name=name, description='')
        Component.objects.create(**common, component_key='title', component_name='Title', type='title', props={}, layout={}, parent_component_id=None)
        start = WorkflowNode.objects.create(**common, type='start', name='Start', props={'field_permissions': {'title': 'required'}}, layout={})
        props = {'assignee_type': 'users', 'assignee': str(self.user.id), 'assignment_strategy': 'direct', 'field_permissions': {}}
        if child:
            props.update(assignee_type='childticket', child_tasks=[{'key': 'vm', 'name': 'Virtual machine', 'workflow_id': str(self.child_flow.id), 'version_name': 'v1', 'field_mappings': [{'target_key': 'title', 'source_type': 'template', 'value': '{title} VM'}]}])
        work = WorkflowNode.objects.create(**common, type='normal', name='Implementation', props=props, layout={})
        end = WorkflowNode.objects.create(**common, type='end', name='End', props={}, layout={})
        submit = Edge.objects.create(**common, source_node=start, target_node=work, type='agree', name='Submit', props={}, layout={})
        Edge.objects.create(**common, source_node=work, target_node=end, type='agree', name='Complete', props={}, layout={})
        return flow, version, start, work, end, submit

    def test_real_child_creation_is_idempotent_and_copies_parent_fields(self):
        reconcile(self.tenant.id, self.parent.id)
        batch = ChildTicketBatch.objects.get(parent=self.parent)
        task = batch.tasks.get()
        self.assertEqual(task.state, 'waiting', task.error)
        child = Record.objects.get(id=task.child_id)
        self.assertEqual(child.parent_ticket_id, self.parent.id)
        self.assertEqual(child.parent_ticket_node_id, self.work.id)
        self.assertEqual(child.creator_id, self.parent.creator_id)
        self.assertEqual(child.title, 'Application resources VM')
        reconcile(self.tenant.id, self.parent.id)
        self.assertEqual(ChildTicketBatch.objects.filter(parent=self.parent).count(), 1)
        self.assertEqual(Record.objects.filter(parent_ticket=self.parent).count(), 1)

    def test_current_release_is_resolved_once_per_batch(self):
        props = deepcopy(self.work.props)
        props['child_tasks'][0].update(version_mode='current', version_name='obsolete')
        self.work.props = props; self.work.save()
        reconcile(self.tenant.id, self.parent.id, create_only=True)
        task = ChildTicketTask.objects.get(batch__parent=self.parent)
        self.assertEqual(task.payload['version_name'], 'v1')
        self.child_version.type = 'candidate'; self.child_version.save()
        Version.objects.create(tenant_id=self.tenant.id, workflow=self.child_flow, name='v2', type='default')
        reconcile(self.tenant.id, self.parent.id)
        task.refresh_from_db()
        self.assertEqual(task.state, 'waiting', task.error)
        self.assertEqual(task.child.workflow_version_id, self.child_version.id)

    def test_finished_child_advances_parent_once_and_logs_system_actor(self):
        reconcile(self.tenant.id, self.parent.id)
        task = ChildTicketTask.objects.get(batch__parent=self.parent)
        Record.objects.filter(id=task.child_id).update(act_state='finished')
        reconcile(self.tenant.id, self.parent.id)
        self.parent.refresh_from_db()
        self.assertEqual(self.parent.act_state, 'finished')
        self.assertEqual(ChildTicketBatch.objects.get(parent=self.parent).state, 'completed')
        histories = FlowHistory.objects.filter(ticket=self.parent, processor_type='system')
        count = histories.count()
        self.assertGreaterEqual(count, 2)
        reconcile(self.tenant.id, self.parent.id)
        self.assertEqual(histories.count(), count)

    def test_closed_and_deleted_children_are_terminal(self):
        for terminal in ['closed', 'deleted']:
            with self.subTest(terminal=terminal):
                if not Node.objects.filter(ticket=self.parent, node=self.work).exists():
                    Node.objects.create(tenant_id=self.tenant.id, ticket=self.parent, node=self.work, assignee_type='childticket', all_assignee_result={})
                Node.objects.filter(ticket=self.parent, node=self.work).update(is_active=True)
                Record.objects.filter(id=self.parent.id).update(act_state='on_going')
                reconcile(self.tenant.id, self.parent.id)
                batch = ChildTicketBatch.objects.get(parent=self.parent, active=True)
                task = batch.tasks.get()
                if terminal == 'deleted':
                    # ORM deletion is deliberately observed through the deletion signal.
                    Record.objects.get(id=task.child_id).delete()
                else:
                    Record.objects.filter(id=task.child_id).update(act_state='closed')
                reconcile(self.tenant.id, self.parent.id)
                batch.refresh_from_db()
                self.assertEqual(batch.state, 'completed')

    def test_old_batch_cannot_advance_after_parent_leaves_node(self):
        reconcile(self.tenant.id, self.parent.id)
        old = ChildTicketBatch.objects.get(parent=self.parent)
        Node.objects.filter(id=self.entry.id).update(is_active=False)
        reconcile(self.tenant.id, self.parent.id)
        old.refresh_from_db(); self.assertFalse(old.active)
        ChildTicketTask.objects.filter(batch=old).update(state='finished')
        Node.objects.filter(id=self.entry.id).update(is_active=True)
        reconcile(self.tenant.id, self.parent.id)
        self.assertEqual(ChildTicketBatch.objects.filter(parent=self.parent).count(), 2)
        self.parent.refresh_from_db(); self.assertEqual(self.parent.act_state, 'on_going')

    def test_disabled_child_creation_fails_without_duplicate_then_can_retry(self):
        self.child_flow.is_active = False; self.child_flow.save()
        reconcile(self.tenant.id, self.parent.id)
        task = ChildTicketTask.objects.get(batch__parent=self.parent)
        self.assertEqual(task.state, 'failed')
        self.assertFalse(task.child_id)
        self.child_flow.is_active = True; self.child_flow.save()
        task.state = 'pending'; task.save()
        reconcile(self.tenant.id, self.parent.id)
        task.refresh_from_db(); self.assertEqual(task.state, 'waiting')
        self.assertEqual(Record.objects.filter(parent_ticket=self.parent).count(), 1)

    def test_hook_registration_requires_correct_batch_and_is_idempotent(self):
        props = self.work.props; props['child_generation'] = 'hook'; self.work.props = props; self.work.save()
        reconcile(self.tenant.id, self.parent.id)
        batch = ChildTicketBatch.objects.get(parent=self.parent)
        payload = {'workflow_id': str(self.child_flow.id), 'parent_ticket_id': str(self.parent.id), 'parent_ticket_node_id': str(self.work.id), 'child_task_key': 'vm'}
        with self.assertRaises(CustomCommonException): prepare_parent_link(self.tenant.id, self.user.id, payload)
        payload.update(child_batch_id=str(batch.id), action_id=str(self.child_submit.id), fields={'title': 'Hook generated'})
        first = tickets.new_ticket(self.tenant.id, 'loonflow', self.user.id, dict(payload))
        second = tickets.new_ticket(self.tenant.id, 'loonflow', self.user.id, dict(payload))
        self.assertEqual(first, second)

    def test_sensitive_mapping_is_rejected_and_template_is_not_executed(self):
        self.assertEqual(mapped_fields({'field_mappings': [{'target_key': 'title', 'source_type': 'template', 'value': '{title} DNS'}]}, {'title': 'App'}, {'title'}), {'title': 'App DNS'})
        with self.assertRaises(CustomCommonException): mapped_fields({'field_mappings': [{'target_key': 'title', 'source_type': 'template', 'value': '{secret}'}]}, {'secret': 'private'}, {'title'})

    def test_empty_generation_does_not_silently_advance(self):
        props = self.work.props
        props['child_tasks'][0]['conditions'] = [{'conditions': [{'field_name': 'title', 'field_type': 'text', 'operator': '==', 'value': 'not matching'}]}]
        self.work.props = props; self.work.save()
        reconcile(self.tenant.id, self.parent.id)
        batch = ChildTicketBatch.objects.get(parent=self.parent)
        self.assertTrue(batch.error); self.assertEqual(batch.tasks.count(), 0)
        self.parent.refresh_from_db(); self.assertEqual(self.parent.act_state, 'on_going')

    def test_waits_for_every_child_and_preserves_unrelated_parallel_branch(self):
        props = deepcopy(self.work.props)
        other = deepcopy(props['child_tasks'][0]); other.update(key='dns', name='DNS')
        props['child_tasks'].append(other); self.work.props = props; self.work.save()
        Node.objects.filter(id=self.entry.id).update(in_parallel=True, parallel_node_id=self.work.id)
        parallel_node = WorkflowNode.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version, name='Other approval', type='normal', props={'assignee_type': 'users', 'assignee': str(self.user.id)}, layout={})
        Node.objects.create(tenant_id=self.tenant.id, ticket=self.parent, node=parallel_node, assignee_type='users', assignee=str(self.user.id), in_parallel=True, parallel_node_id=self.work.id, all_assignee_result={})
        reconcile(self.tenant.id, self.parent.id)
        tasks = list(ChildTicketTask.objects.filter(batch__parent=self.parent).order_by('task_key'))
        self.assertEqual(len(tasks), 2)
        Record.objects.filter(id=tasks[0].child_id).update(act_state='finished')
        reconcile(self.tenant.id, self.parent.id)
        self.assertTrue(Node.objects.filter(ticket=self.parent, node=self.work, is_active=True).exists())
        Record.objects.filter(id=tasks[1].child_id).update(act_state='finished')
        reconcile(self.tenant.id, self.parent.id)
        self.assertTrue(Node.objects.filter(ticket=self.parent, node=parallel_node, is_active=True).exists())

    def test_visual_task_cannot_be_filled_by_external_payload(self):
        reconcile(self.tenant.id, self.parent.id)
        batch = ChildTicketBatch.objects.get(parent=self.parent)
        with self.assertRaises(CustomCommonException):
            prepare_parent_link(self.tenant.id, self.user.id, {'workflow_id': str(self.child_flow.id), 'parent_ticket_id': str(self.parent.id), 'parent_ticket_node_id': str(self.work.id), 'child_task_key': 'vm', 'child_batch_id': str(batch.id)})

    def test_cross_tenant_link_is_rejected(self):
        with self.assertRaises(CustomCommonException):
            prepare_parent_link(Tenant.objects.create(name='Foreign').id, self.user.id, {'parent_ticket_id': str(self.parent.id)})

    def test_mapping_transforms_are_typed_and_support_stored_multiselect_values(self):
        task = {'field_mappings': [
            {'target_key': 'memory_mb', 'source_type': 'parent_field', 'source_key': 'memory', 'transform': 'number', 'factor': '1024', 'offset': '0'},
            {'target_key': 'date', 'source_type': 'parent_field', 'source_key': 'date', 'transform': 'date', 'date_format': 'compact'},
            {'target_key': 'options', 'source_type': 'parent_field', 'source_key': 'options', 'transform': 'option_map', 'option_map': [{'from': 'a', 'to': 'x'}, {'from': 'b', 'to': 'y'}]},
        ]}
        result = mapped_fields(task, {'memory': '1.5', 'date': '2026-12-18T10:30:00', 'options': 'a,b'}, {'memory', 'date', 'options'})
        self.assertEqual(result, {'memory_mb': Decimal('1536'), 'date': '20261218', 'options': ['x', 'y']})

    def test_manual_assignment_invalidates_old_waiting_batch(self):
        reconcile(self.tenant.id, self.parent.id)
        Node.objects.filter(ticket=self.parent, node=self.work).update(assignee_type='users')
        reconcile(self.tenant.id, self.parent.id)
        self.assertFalse(ChildTicketBatch.objects.get(parent=self.parent).active)

    def test_related_viewer_cannot_retry_or_see_unrelated_child_details(self):
        reconcile(self.tenant.id, self.parent.id)
        viewer = User.objects.create(tenant_id=self.tenant.id, name='Viewer', email='viewer.child@example.com', type='normal')
        TicketUser.objects.create(tenant_id=self.tenant.id, ticket=self.parent, user_id=viewer.id, as_processor=True)
        factory = RequestFactory()
        def request(method, data=None):
            req = getattr(factory, method)('/api/v1.0/tickets/test/child_tasks', data=json.dumps(data or {}) if method == 'post' else {}, content_type='application/json')
            req.META.update(HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(viewer.id), HTTP_APPNAME='loonflow')
            return req
        response = TicketChildTasksView.as_view()(request('get'), ticket_id=self.parent.id)
        payload = json.loads(response.content)
        self.assertEqual(payload['code'], 0)
        self.assertFalse(payload['data']['can_retry'])
        self.assertIsNone(payload['data']['batches'][0]['tasks'][0]['ticket_id'])
        self.assertEqual(payload['data']['batches'][0]['tasks'][0]['title'], '')
        self.assertEqual(payload['data']['batches'][0]['tasks'][0]['pending_people'], [])
        batch = ChildTicketBatch.objects.get(parent=self.parent)
        response = TicketChildTasksView.as_view()(request('post', {'batch_id': str(batch.id)}), ticket_id=self.parent.id)
        self.assertEqual(json.loads(response.content)['code'], -1)

    def test_assigned_child_draft_can_be_completed_by_any_recipient(self):
        recipient = User.objects.create(tenant_id=self.tenant.id, name='Checker', email='checker@example.com', type='normal')
        props = deepcopy(self.work.props)
        props['child_tasks'][0].update(creation_mode='draft', recipient_type='users', recipient_ids=[str(recipient.id), str(self.user.id)], field_mappings=[])
        self.work.props = props; self.work.save()
        reconcile(self.tenant.id, self.parent.id)
        task = ChildTicketTask.objects.get(batch__parent=self.parent)
        self.assertEqual(task.state, 'draft', task.error)
        child = task.child
        self.assertEqual(child.act_state, 'in_draft')
        self.assertTrue(tickets.ticket_view_permission_check(self.tenant.id, child.id, str(recipient.id)))
        tickets.save_ticket_draft(self.tenant.id, 'loonflow', str(recipient.id), {'ticket_id': str(child.id), 'fields': {'title': 'Checked resources'}})
        actions, node = tickets.get_ticket_detail_actions(self.tenant.id, str(child.id), str(recipient.id))
        self.assertIn('save_draft', [action['type'] for action in actions])
        tickets.handle_ticket(self.tenant.id, 'loonflow', str(child.id), str(recipient.id), {'action_type': 'agree', 'action_id': str(self.child_submit.id), 'action_props': {'node_id': str(self.child_start.id)}, 'fields': {'title': 'Checked resources'}})
        child.refresh_from_db(); self.assertEqual(child.act_state, 'on-going')
        with self.assertRaises(CustomCommonException):
            tickets.handle_ticket_edge_action(self.tenant.id, str(child.id), str(self.user.id), {'action_id': str(self.child_submit.id), 'action_props': {'node_id': str(self.child_start.id)}, 'fields': {'title': 'Duplicate'}})

    def test_role_draft_resolves_members_and_excludes_other_users(self):
        recipient = User.objects.create(tenant_id=self.tenant.id, name='Role checker', email='role.checker@example.com', type='normal')
        outsider = User.objects.create(tenant_id=self.tenant.id, name='Other', email='other.checker@example.com', type='normal')
        role = Role.objects.create(tenant_id=self.tenant.id, name='Resource checkers', kind='ticket')
        UserRole.objects.create(tenant_id=self.tenant.id, role=role, user=recipient)
        props = deepcopy(self.work.props)
        props['child_tasks'][0].update(creation_mode='draft', recipient_type='roles', recipient_ids=[str(role.id)], field_mappings=[])
        self.work.props = props; self.work.save()
        reconcile(self.tenant.id, self.parent.id)
        child = ChildTicketTask.objects.get(batch__parent=self.parent).child
        self.assertEqual(child.act_state, 'in_draft')
        self.assertTrue(tickets.ticket_assignee_permission_check(self.tenant.id, str(child.id), str(recipient.id)))
        self.assertFalse(tickets.ticket_view_permission_check(self.tenant.id, child.id, str(outsider.id)))
        with self.assertRaises(CustomCommonException): tickets.save_ticket_draft(self.tenant.id, 'loonflow', str(outsider.id), {'ticket_id': str(child.id), 'fields': {'title': 'not allowed'}})
