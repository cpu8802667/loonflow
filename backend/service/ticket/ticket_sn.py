"""Globally unique, four-digit daily ticket sequence shared by equal prefixes."""
import re
from django.db import transaction
from django.utils import timezone
from apps.workflow.models import BasicInfo
from apps.ticket.models import SnSequence
from service.exception.custom_common_exception import CustomCommonException


def validate_prefix(value):
    if not isinstance(value, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,20}', value):
        raise CustomCommonException('工单编号前缀限1～20个字母、数字、下划线或短横线')
    return value


@transaction.atomic
def allocate_sn(tenant, workflow, version, day=None):
    basic = BasicInfo.objects.filter(tenant_id=tenant, workflow_id=workflow, version_id=version).select_related('ticket_category').first()
    prefix = validate_prefix(basic.ticket_category.prefix if basic and basic.ticket_category else basic.sn_prefix if basic else 'SR-')
    day = day or timezone.localdate()
    # get_or_create handles concurrent first allocation using the unique constraint.
    row, _ = SnSequence.objects.get_or_create(prefix=prefix, day=day)
    row = SnSequence.objects.select_for_update().get(pk=row.pk)
    if row.last_value >= 9999:
        raise CustomCommonException(f'前缀“{prefix}”当日四位流水号已用完，请联系管理员调整工单类型前缀或次日再试')
    row.last_value += 1
    row.save(update_fields=['last_value'])
    return f'{prefix}{day:%Y%m%d}{row.last_value:04d}'
