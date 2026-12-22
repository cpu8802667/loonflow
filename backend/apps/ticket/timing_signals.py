from django.db.models.signals import post_save, pre_delete
from django.dispatch import receiver
from apps.ticket.models import Record, FlowHistory, Node
from apps.account.models import Tenant


@receiver(post_save, sender=Tenant)
def tenant_timing_job(sender, instance, created, raw=False, **kwargs):
    if created and not raw:
        from apps.ticket.timing_models import TimingJob
        TimingJob.objects.get_or_create(tenant_id=instance.id)


@receiver(post_save, sender=FlowHistory)
def history_timing(sender, instance, created, raw=False, **kwargs):
    if created and not raw:
        from service.ticket.timing import record_event
        record_event(instance)


@receiver(post_save, sender=Node)
def node_timing(sender, instance, raw=False, **kwargs):
    if not raw:
        from service.ticket.timing import sync
        sync(instance.tenant_id, instance.ticket_id, 'assignment')


@receiver(pre_delete, sender=Record)
def deleted_timing(sender, instance, **kwargs):
    from service.ticket.timing import finish
    from apps.ticket.timing_models import TicketNodeVisit, TicketTimingEvent
    from django.utils import timezone
    now = timezone.now()
    for visit in TicketNodeVisit.objects.select_for_update().filter(tenant_id=instance.tenant_id, ticket_id=instance.id, left_at__isnull=True):
        finish(visit, now, 'deleted')
    TicketTimingEvent.objects.create(tenant_id=instance.tenant_id, ticket_id=instance.id, sn=instance.sn,
        workflow_id=instance.workflow_id, version_id=instance.workflow_version_id, action='delete', occurred_at=now)
    from apps.ticket.sla_models import TicketSLA, TicketSLAMetric
    TicketSLA.objects.filter(tenant_id=instance.tenant_id, ticket_id=instance.id).update(closed_at=now, outcome='deleted')
    TicketSLAMetric.objects.filter(tenant_id=instance.tenant_id, sla_id=instance.id).update(state='abnormal', calculated_at=now)
