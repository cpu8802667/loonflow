from decimal import Decimal
from django.test import SimpleTestCase
from service.ticket.ticket_field_service import coerce_custom_field_number_value
from service.exception.custom_common_exception import CustomCommonException


class TicketNumberValuesTests(SimpleTestCase):
    def test_valid_boundaries_and_empty_values(self):
        for value in ('9999999999.9999999999', '-9999999999.9999999999', '0', '1e-10'):
            self.assertEqual(coerce_custom_field_number_value(value, '申请数量'), Decimal(value))
        self.assertIsNone(coerce_custom_field_number_value('', '申请数量'))
        self.assertIsNone(coerce_custom_field_number_value(None, '申请数量'))

    def test_invalid_values_have_field_error(self):
        for value in ('10000000000', '-10000000000', '1e30', '0.00000000001', 'NaN', 'Infinity', 'abc', True):
            with self.subTest(value=value):
                with self.assertRaisesRegex(CustomCommonException, '申请数量'):
                    coerce_custom_field_number_value(value, '申请数量')
