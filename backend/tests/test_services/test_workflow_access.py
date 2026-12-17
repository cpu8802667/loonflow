from unittest.mock import patch
from django.test import TestCase, RequestFactory
from apps.ticket.views import TicketListView
import json
from apps.account.models import Tenant, User, Role, UserRole, Dept, UserDept
from apps.workflow.models import Record as Workflow, Version, BasicInfo, Permission, Node
from apps.ticket.models import Record as Ticket, Node as TicketNode, User as TicketUser, FlowHistory
from service.workflow.workflow_permission_service import workflow_permission_service_ins as access
from service.ticket.ticket_base_service import ticket_base_service_ins as tickets
from service.exception.custom_common_exception import CustomCommonException


class WorkflowAccessTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Access')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='Viewer', email='viewer@test.com', type='user')
        self.admin = User.objects.create(tenant_id=self.tenant.id, name='Admin', email='admin@test.com', type='admin')
        self.other = User.objects.create(tenant_id=self.tenant.id, name='Handler', email='handler@test.com', type='user')
        self.role = Role.objects.create(tenant_id=self.tenant.id, name='Operations')
        menu_role = Role.objects.create(tenant_id=self.tenant.id, name='Ticket menu access', kind='menu', menu_permissions=['ticket_view', 'ticket_intervene'])
        UserRole.objects.create(tenant_id=self.tenant.id, user=self.user, role=menu_role)
        self.workflow = Workflow.objects.create(tenant_id=self.tenant.id)
        self.version = Version.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, name='v1', type='default')
        self.v2 = Version.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, name='v2', type='candidate')
        for version in [self.version, self.v2]:
            BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=version, name='Test flow', description='')
        self.node = Node.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version, name='Review', type='common', props={}, layout={})
        self.ticket = Ticket.objects.create(tenant_id=self.tenant.id, creator_id=self.admin.id, workflow=self.workflow, workflow_version=self.version, title='Access ticket', act_state='on-going')
        self.tn = TicketNode.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, node=self.node, assignee_type='users', assignee=str(self.other.id), all_assignee_result={str(self.other.id): ''})
        TicketUser.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, user_id=self.other.id, as_assignee=True, assignee_node_ids=str(self.node.id))

    def grant(self, **config):
        access.update_workflow_permission(self.tenant.id, self.workflow.id, self.version.id, self.admin.id, config)

    def listing(self, category='view', user=None):
        return tickets.get_ticket_list(tenant_id=self.tenant.id, user_id=str((user or self.user).id), category=category, app_name='loonflow')

    def test_role_grants_list_detail_and_admin_actions_then_revokes(self):
        membership = UserRole.objects.create(tenant_id=self.tenant.id, user=self.user, role=self.role)
        self.grant(dispatcher_role_id_list=[str(self.role.id)])
        for category in ['view', 'intervene']:
            self.assertEqual(self.listing(category)['paginator_info']['total'], 1)
        self.assertTrue(tickets.ticket_view_permission_check(self.tenant.id, self.ticket.id, self.user.id))
        actions, node = tickets.get_ticket_detail_admin_actions(self.tenant.id, self.ticket.id, self.user.id)
        self.assertEqual({item['type'] for item in actions}, {'force_forward', 'force_close'})
        self.assertEqual(node, str(self.node.id))
        membership.delete()
        self.assertEqual(self.listing('intervene')['paginator_info']['total'], 0)
        self.assertFalse(tickets.ticket_view_permission_check(self.tenant.id, self.ticket.id, self.user.id))

    def test_version_and_tenant_scoping_and_private_drafts(self):
        self.grant(viewer_id_list=[str(self.user.id)])
        Ticket.objects.create(tenant_id=self.tenant.id, creator_id=self.admin.id, workflow=self.workflow, workflow_version=self.v2, act_state='on-going')
        draft = Ticket.objects.create(tenant_id=self.tenant.id, creator_id=self.admin.id, workflow=self.workflow, workflow_version=self.version, act_state='in_draft')
        foreign = Tenant.objects.create(name='Foreign')
        outsider = User.objects.create(tenant_id=foreign.id, name='Other', email='other@test.com')
        Permission.objects.create(tenant_id=foreign.id, workflow=self.workflow, version=self.v2, permission='view', target_type='user', target=str(self.user.id))
        self.assertEqual(self.listing()['paginator_info']['total'], 1)
        self.assertFalse(tickets.ticket_view_permission_check(self.tenant.id, draft.id, self.user.id))
        with self.assertRaises(CustomCommonException): self.grant(viewer_id_list=[str(outsider.id)])
        self.assertEqual(self.listing()['paginator_info']['total'], 1)

    def test_department_round_trip_and_removal(self):
        parent = Dept.objects.create(tenant=self.tenant, name='Parent', leader=self.admin)
        child = Dept.objects.create(tenant=self.tenant, name='Child', leader=self.admin, parent_dept=parent)
        UserDept.objects.create(tenant_id=self.tenant.id, user=self.user, dept=child)
        self.grant(viewer_dept_id_list=[str(parent.id)])
        data = access.get_workflow_fd_permission(self.tenant.id, self.workflow.id, self.version.id)
        self.assertEqual(data['viewer_id_list'], [])
        self.assertEqual(data['viewer_dept_id_list'], [str(parent.id)])
        self.assertEqual(self.listing()['paginator_info']['total'], 1)
        self.grant()
        self.assertEqual(self.listing()['paginator_info']['total'], 0)

    def test_viewer_cannot_intervene_and_reason_required(self):
        self.grant(viewer_role_id_list=[str(self.role.id)])
        UserRole.objects.create(tenant_id=self.tenant.id, user=self.user, role=self.role)
        self.assertEqual(tickets.get_ticket_detail_admin_actions(self.tenant.id, self.ticket.id, self.user.id)[0], [])
        with self.assertRaises(CustomCommonException):
            tickets.handle_ticket_admin_action(self.tenant.id, self.ticket.id, self.user.id, {'action_type': 'force_close'})
        with self.assertRaisesRegex(CustomCommonException, '原因'):
            tickets.handle_ticket_admin_action(self.tenant.id, self.ticket.id, self.admin.id, {'action_type': 'force_close'})

    def test_force_assignment_updates_assignee_audit_and_notification_after_commit(self):
        self.grant(dispatcher_id_list=[str(self.user.id)])
        with patch('tasks.flow_notification_task.apply_async') as send:
            with self.captureOnCommitCallbacks(execute=True):
                tickets.handle_ticket(self.tenant.id, 'loonflow', self.ticket.id, self.user.id, {
                    'action_type': 'force_forward', 'action_props': {'node_id': str(self.node.id), 'target_assignee_id': str(self.admin.id), 'comment': '调度调整'}})
                send.assert_not_called()
            send.assert_called_once()
        self.tn.refresh_from_db()
        self.assertEqual(self.tn.assignee, str(self.admin.id))
        self.assertFalse(TicketUser.objects.get(ticket=self.ticket, user_id=self.other.id).as_assignee)
        self.assertTrue(TicketUser.objects.get(ticket=self.ticket, user_id=self.admin.id).as_assignee)
        history = FlowHistory.objects.get(ticket=self.ticket, action_type='force_forward')
        self.assertIn('调度调整', history.comment)
        self.assertIn('Handler', history.comment)
        self.assertEqual(history.ticket_data['_intervention']['target_assignee_id'], str(self.admin.id))

    def test_completed_ticket_not_intervenable_and_admin_sees_lists(self):
        self.assertEqual(self.listing('intervene', self.admin)['paginator_info']['total'], 1)
        self.ticket.act_state = 'finished'; self.ticket.save()
        self.assertEqual(tickets.get_ticket_detail_admin_actions(self.tenant.id, self.ticket.id, self.admin.id)[0], [])
        with self.assertRaisesRegex(CustomCommonException, '状态'):
            tickets.handle_ticket_admin_action(self.tenant.id, self.ticket.id, self.admin.id, {'action_type': 'force_close', 'action_props': {'comment': 'test'}})

    def test_force_close_clears_todos_and_keeps_audit(self):
        Node.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version, name='End', type='end', layout={}, props={})
        with patch('tasks.flow_action_hook_task.apply_async') as hook:
            with self.captureOnCommitCallbacks(execute=True):
                tickets.handle_ticket(self.tenant.id, 'loonflow', self.ticket.id, self.admin.id, {
                    'action_type': 'force_close', 'action_props': {'comment': '异常关闭'}})
            hook.assert_called_once()
        self.ticket.refresh_from_db()
        self.assertEqual(self.ticket.act_state, 'force_closed')
        self.assertFalse(TicketUser.objects.filter(ticket=self.ticket, as_assignee=True).exists())
        self.assertEqual(FlowHistory.objects.get(ticket=self.ticket).comment, '异常关闭')

    def test_force_assignment_can_move_to_start_and_preserves_other_active_branch(self):
        target = Node.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version, name='Start', type='start', layout={}, props={})
        branch = Node.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version, name='Other branch', type='common', layout={}, props={})
        TicketNode.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, node=branch, assignee_type='users', assignee=str(self.other.id), all_assignee_result={str(self.other.id): ''})
        with patch('tasks.flow_notification_task.apply_async') as send:
            with self.captureOnCommitCallbacks(execute=True):
                tickets.handle_ticket(self.tenant.id, 'loonflow', self.ticket.id, self.admin.id, {
                    'action_type': 'force_forward', 'action_props': {'node_id': str(self.node.id), 'target_node_id': str(target.id),
                        'target_assignee_id': str(self.admin.id), 'comment': '退回重填'}})
            send.assert_called_once_with(args=[str(self.tenant.id), str(self.ticket.id), str(target.id)], queue='loonflow')
        self.tn.refresh_from_db()
        self.assertFalse(self.tn.is_active)
        self.assertEqual(set(TicketNode.objects.filter(ticket=self.ticket, is_active=True).values_list('node_id', flat=True)), {target.id, branch.id})
        self.assertEqual(TicketUser.objects.get(ticket=self.ticket, user=self.admin).assignee_node_ids, str(target.id))
        self.assertEqual(TicketUser.objects.get(ticket=self.ticket, user=self.other).assignee_node_ids, str(branch.id))
        self.assertIn('Review → Start', FlowHistory.objects.get(ticket=self.ticket).comment)

    def test_assignment_targets_include_all_non_end_nodes_and_reject_end_or_foreign_version(self):
        targets = [Node.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version,
            name=kind, type=kind, layout={}, props={}) for kind in ['start', 'hook', 'timer', 'parallel', 'exclusive', 'end']]
        foreign = Node.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.v2, name='v2', type='common', layout={}, props={})
        actions, _ = tickets.get_ticket_detail_admin_actions(self.tenant.id, self.ticket.id, self.admin.id)
        forward = next(item for item in actions if item['type'] == 'force_forward')
        self.assertEqual({item['id'] for item in forward['props']['target_nodes']}, {str(self.node.id)} | {str(item.id) for item in targets if item.type != 'end'})
        for target in [targets[-1], foreign]:
            with self.assertRaises(CustomCommonException):
                tickets.handle_ticket(self.tenant.id, 'loonflow', self.ticket.id, self.admin.id, {
                    'action_type': 'force_forward', 'action_props': {'node_id': str(self.node.id), 'target_node_id': str(target.id),
                        'target_assignee_id': str(self.admin.id), 'comment': '不能跨版本或跳到结束'}})
        self.tn.refresh_from_db()
        self.assertTrue(self.tn.is_active)

    def test_force_assignment_to_automatic_nodes_creates_selected_person_todo(self):
        current = self.node
        with patch('tasks.flow_notification_task.apply_async'):
            for kind in ['hook', 'timer', 'parallel', 'exclusive']:
                target = Node.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version,
                    name=kind, type=kind, layout={}, props={})
                tickets.handle_ticket(self.tenant.id, 'loonflow', self.ticket.id, self.admin.id, {
                    'action_type': 'force_forward', 'action_props': {'node_id': str(current.id), 'target_node_id': str(target.id),
                        'target_assignee_id': str(self.admin.id), 'comment': '人工接管'}})
                active = TicketNode.objects.get(ticket=self.ticket, is_active=True)
                self.assertEqual(active.node_id, target.id)
                self.assertEqual(active.assignee_type, 'users')
                self.assertEqual(active.assignee, str(self.admin.id))
                current = target

    def test_observer_fields_are_readonly_and_hidden_fields_filtered(self):
        self.node.props = {'field_permissions': {'secret': 'hidden', 'visible': 'required'}}
        self.node.save()
        components = [{'type': 'row', 'children': [
            {'component_key': key, 'props': {}, 'component_permission': 'required'} for key in ['secret', 'visible']]}]
        with patch('service.ticket.ticket_base_service.workflow_base_service_ins.get_workflow_view_form', return_value=components), \
             patch('service.ticket.ticket_base_service.workflow_base_service_ins.build_workflow_metadata_for_ticket_form', return_value={}), \
             patch('service.ticket.ticket_base_service.ticket_field_service_ins.get_ticket_all_field_value', return_value={'secret': 'private', 'visible': 'public'}):
            result, _ = tickets.get_ticket_detail_form(self.tenant.id, str(self.user.id), self.ticket.id)
        self.assertEqual([f['component_key'] for f in result[0]['children']], ['visible'])
        self.assertEqual(result[0]['children'][0]['component_permission'], 'readonly')

    def test_parallel_assignment_requires_active_node_and_preserves_other_branch(self):
        branch = Node.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version, name='Branch', type='common', layout={}, props={})
        TicketNode.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, node=branch, assignee_type='users', assignee=str(self.other.id), all_assignee_result={str(self.other.id): ''})
        relation = TicketUser.objects.get(ticket=self.ticket, user_id=self.other.id)
        relation.assignee_node_ids = f'{self.node.id},{branch.id}'; relation.save()
        with patch('tasks.flow_notification_task.apply_async'):
            tickets.handle_ticket(self.tenant.id, 'loonflow', self.ticket.id, self.admin.id, {
                'action_type': 'force_forward', 'action_props': {'node_id': str(self.node.id), 'target_assignee_id': str(self.admin.id), 'comment': '仅调整一支'}})
        relation.refresh_from_db()
        self.assertTrue(relation.as_assignee)
        self.assertEqual(relation.assignee_node_ids, str(branch.id))

    def test_legacy_dispatcher_grant_and_revocation_roundtrip(self):
        Permission.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version,
                                  permission='intervene', target_type='user', target=str(self.user.id))
        self.assertEqual(self.listing('intervene')['paginator_info']['total'], 1)
        config = access.get_workflow_fd_permission(self.tenant.id, self.workflow.id, self.version.id)
        self.assertEqual(config['dispatcher_id_list'], [str(self.user.id)])
        self.grant(**config)
        self.assertEqual(self.listing('intervene')['paginator_info']['total'], 1)
        self.grant()
        self.assertEqual(self.listing('intervene')['paginator_info']['total'], 0)

    def test_filtered_lists_keep_matching_workflow_and_state(self):
        self.grant(viewer_id_list=[str(self.user.id)])
        result = tickets.get_ticket_list(tenant_id=self.tenant.id, user_id=str(self.user.id), category='view',
                                        app_name='loonflow', workflow_ids=str(self.workflow.id), act_state='on-going')
        self.assertEqual(result['paginator_info']['total'], 1)
        self.assertEqual(result['ticket_result_restful_list'][0]['current_node_names'], ['Review'])
        self.assertEqual(result['ticket_result_restful_list'][0]['current_assignee_names'], ['Handler'])
        result = tickets.get_ticket_list(tenant_id=self.tenant.id, user_id=str(self.user.id), category='view',
                                        app_name='loonflow', act_state='finished')
        self.assertEqual(result['paginator_info']['total'], 0)

    def test_list_endpoint_accepts_state_filters_through_request_validation(self):
        for state, expected_total in [('on_going', 1), ('on-going', 1), ('', 1), ('force_closed', 0), ('finished', 0)]:
            with self.subTest(state=state):
                request = RequestFactory().get('/', {'category': 'intervene', 'act_state': state})
                request.META.update(HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.admin.id), HTTP_APPNAME='loonflow')
                response = json.loads(TicketListView.as_view()(request).content)
                self.assertEqual(response['code'], 0, response)
                self.assertEqual(response['data']['total'], expected_total)

    def test_batch_close_partial_success_permission_and_duplicate_ids(self):
        from apps.ticket.views import TicketBatchCloseView
        self.grant(dispatcher_id_list=[str(self.user.id)])
        Node.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version, name='End', type='end', layout={}, props={})
        denied = Ticket.objects.create(tenant_id=self.tenant.id, creator_id=self.admin.id, workflow=self.workflow, workflow_version=self.v2, act_state='on-going')
        request = RequestFactory().post('/', data=json.dumps({'ticket_ids': [str(self.ticket.id), str(denied.id), str(self.ticket.id)], 'comment': '批量清理'}), content_type='application/json')
        request.META.update(HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id), HTTP_APPNAME='loonflow')
        response = json.loads(TicketBatchCloseView.as_view()(request).content)
        self.assertEqual(response['data']['closed_count'], 1)
        self.assertEqual(len(response['data']['results']), 2)
        self.assertFalse(response['data']['results'][1]['success'])
        denied.refresh_from_db(); self.ticket.refresh_from_db()
        self.assertEqual(denied.act_state, 'on-going')
        self.assertEqual(self.ticket.act_state, 'force_closed')
        self.assertEqual(FlowHistory.objects.filter(ticket=self.ticket).count(), 1)

    def test_user_options_are_paged_without_directory_count(self):
        from service.account.account_user_service import account_user_service_ins
        from django.test.utils import CaptureQueriesContext
        from django.db import connection
        foreign = Tenant.objects.create(name='Other')
        User.objects.create(tenant_id=foreign.id, name='Outside', email='outside@test.com')
        with CaptureQueriesContext(connection) as queries:
            page = account_user_service_ins.get_user_options(self.tenant.id, per_page=2)
        self.assertEqual(len(page['user_info_list']), 2)
        self.assertTrue(page['has_more'])
        self.assertFalse(any('COUNT(' in query['sql'].upper() for query in queries))
        next_page = account_user_service_ins.get_user_options(self.tenant.id, page=2, per_page=2)
        self.assertFalse(next_page['has_more'])
        self.assertFalse({row['id'] for row in page['user_info_list']} & {row['id'] for row in next_page['user_info_list']})
        exact = account_user_service_ins.get_user_options(self.tenant.id, search='handler@test.com')
        self.assertEqual([row['id'] for row in exact['user_info_list']], [str(self.other.id)])
