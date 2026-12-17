from unittest import TestCase
from service.ticket.field_visibility import hidden_linked_fields, validate_field_visibility, mark_controlled_fields
from service.exception.custom_common_exception import CustomCommonException


class FieldVisibilityTests(TestCase):
    def setUp(self):
        self.fields = [dict(component_key='choice', type='radio', props={
            'options_with_keys': [{'key': 'A'}, {'key': 'B'}],
            'option_visibility': [{'option_key': 'A', 'show_field_keys': ['one', 'shared']},
                                  {'option_key': 'B', 'show_field_keys': ['two', 'shared']}]
        })] + [dict(component_key=key, type='text') for key in ('one', 'two', 'shared')]

    def test_radio_and_default_hidden(self):
        self.assertEqual(hidden_linked_fields(self.fields, {}), {'one', 'two', 'shared'})
        self.assertEqual(hidden_linked_fields(self.fields, {'choice': 'A'}), {'two'})
        self.assertEqual(hidden_linked_fields(self.fields, {'choice': 'B'}), {'one'})

    def test_checkbox_and_permission(self):
        self.fields[0]['type'] = 'checkbox'
        for value in (['A', 'B'], 'A,B'):
            self.assertEqual(hidden_linked_fields(self.fields, {'choice': value}), set())
        self.assertEqual(hidden_linked_fields(self.fields, {'choice': ['A']}, {'choice': 'hidden'}), {'one', 'two', 'shared'})

    def test_dropdown_single_and_multiple(self):
        self.fields[0]['type'] = 'select'
        validate_field_visibility(self.fields)
        mark_controlled_fields(self.fields)
        self.assertTrue(self.fields[1]['props']['linkage_controlled'])
        self.assertEqual(hidden_linked_fields(self.fields, {'choice': 'A'}), {'two'})
        self.fields[0]['props']['multiple'] = True
        for value in (['A', 'B'], 'A,B'):
            self.assertEqual(hidden_linked_fields(self.fields, {'choice': value}), set())

    def test_hidden_chain_does_not_activate_from_old_value(self):
        self.fields[1].update(type='radio', props={'options_with_keys': [{'key': 'X'}],
            'option_visibility': [{'option_key': 'X', 'show_field_keys': ['two']}]})
        self.assertEqual(hidden_linked_fields(self.fields, {'choice': '', 'one': 'X'}), {'one', 'two', 'shared'})

    def test_reject_circular_or_malformed_configuration(self):
        validate_field_visibility(self.fields)
        self.fields[0]['props']['option_visibility'][0]['show_field_keys'] = ['choice']
        with self.assertRaises(CustomCommonException):
            validate_field_visibility(self.fields)
        self.fields[0]['props']['option_visibility'] = 'invalid'
        with self.assertRaises(CustomCommonException):
            validate_field_visibility(self.fields)

    def test_marks_dependencies_before_permission_filtering(self):
        mark_controlled_fields(self.fields)
        self.assertTrue(self.fields[1]['props']['linkage_controlled'])
        self.assertFalse(self.fields[0]['props']['linkage_controlled'])
