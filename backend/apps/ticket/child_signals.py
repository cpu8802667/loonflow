from django.db.models.signals import post_delete
from django.dispatch import receiver
from apps.ticket.models import Record, ChildTicketTask

@receiver(post_delete, sender=Record)
def child_deleted(sender, instance, **kwargs):
    from service.ticket.child_tickets import schedule
    tasks = ChildTicketTask.objects.filter(tenant_id=instance.tenant_id, child_id_snapshot=instance.id)
    parents = list(tasks.filter(batch__active=True).values_list('batch__parent_id', flat=True).distinct())
    tasks.update(state='deleted', child=None)
    for parent in parents:
        schedule(instance.tenant_id, parent)
