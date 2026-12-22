from unittest.mock import Mock, patch
from django.test import SimpleTestCase
from service.ticket.ticket_node_service import ticket_node_service_ins


class TicketAssigneeReplaceTests(SimpleTestCase):
    def replace(self, results, source=''):
        record = Mock(assignee_type='users', assignee='pending,other', all_assignee_result=results)
        with patch('service.ticket.ticket_node_service.TicketNode.objects') as objects, patch('service.ticket.timing.sync'):
            objects.get.return_value = record
            ticket_node_service_ins.replace_node_assignee('tenant', 'ticket', 'admin', 'node', source, 'new')
            return objects.filter.return_value.update.call_args.kwargs

    def test_force_replace_preserves_completed_and_removes_pending(self):
        original = {'pending': '', 'other': '', 'completed': 'agree'}
        result = self.replace(original)
        self.assertEqual(result, {'assignee': 'new', 'all_assignee_result': {'completed': 'agree', 'new': ''}})
        self.assertEqual(original, {'pending': '', 'other': '', 'completed': 'agree'})

    def test_empty_results(self):
        for results in ({}, None):
            with self.subTest(results=results):
                self.assertEqual(self.replace(results)['all_assignee_result'], {'new': ''})

    def test_single_forward_keeps_other_assignees(self):
        result = self.replace({'pending': '', 'other': 'agree'}, source='pending')
        self.assertEqual(result['assignee'], 'new,other')
        self.assertEqual(result['all_assignee_result'], {'new': '', 'other': 'agree'})
