import uuid
from django.db import models


class SLAService(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tenant_id = models.UUIDField(db_index=True)
    code = models.CharField(max_length=50)
    name = models.CharField(max_length=100)
    description = models.CharField(max_length=1000, default='')
    workflow_id = models.UUIDField(db_index=True)
    revision = models.PositiveIntegerField(default=1)
    enabled = models.BooleanField(default=True)
    effective_from = models.DateTimeField()
    policy = models.JSONField(default=dict)
    targets = models.JSONField(default=list)
    conditions = models.JSONField(default=list)
    warning_percent = models.PositiveSmallIntegerField(default=80)
    pause_categories = models.JSONField(default=list)
    pause_reasons = models.JSONField(default=list)
    allow_ticket_hold = models.BooleanField(default=False)
    owner_id = models.UUIDField(null=True)
    creator_id = models.UUIDField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['tenant_id', 'code', 'revision'], name='sla_service_revision')]


class TicketSLA(models.Model):
    ticket_id = models.UUIDField(primary_key=True)
    tenant_id = models.UUIDField(db_index=True)
    workflow_id = models.UUIDField()
    service_id = models.UUIDField(null=True)
    snapshot = models.JSONField(default=dict)
    accepted_at = models.DateTimeField(null=True)
    closed_at = models.DateTimeField(null=True)
    outcome = models.CharField(max_length=32, default='')
    binding = models.CharField(max_length=32, default='unconfigured')
    error = models.CharField(max_length=500, default='')
    calculated_at = models.DateTimeField(null=True)


class TicketSLAMetric(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tenant_id = models.UUIDField(db_index=True)
    sla = models.ForeignKey(TicketSLA, on_delete=models.CASCADE, related_name='metrics')
    key = models.CharField(max_length=100)
    name = models.CharField(max_length=200)
    scope = models.CharField(max_length=20)
    category = models.CharField(max_length=50, default='')
    visit_id = models.UUIDField(null=True)
    target_seconds = models.FloatField()
    consumed_seconds = models.FloatField(default=0)
    remaining_seconds = models.FloatField(default=0)
    due_at = models.DateTimeField(null=True)
    state = models.CharField(max_length=32)
    calculated_at = models.DateTimeField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=['sla', 'key'], name='sla_metric_key')]


class TicketHold(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tenant_id = models.UUIDField(db_index=True)
    ticket_id = models.UUIDField(db_index=True)
    visit = models.ForeignKey('ticket.TicketNodeVisit', on_delete=models.DO_NOTHING, db_constraint=False)
    scope = models.CharField(max_length=16, default='branch')
    reason = models.CharField(max_length=100)
    note = models.CharField(max_length=1000, default='')
    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True)
    expected_resume_at = models.DateTimeField(null=True)
    started_by = models.UUIDField()
    ended_by = models.UUIDField(null=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['visit'], condition=models.Q(ended_at__isnull=True), name='sla_one_active_hold')]


class SLARefreshLease(models.Model):
    tenant_id = models.UUIDField(primary_key=True)
    token = models.UUIDField(default=uuid.uuid4)
    expires_at = models.DateTimeField(null=True)
