import uuid
from django.db import models


class TimingRule(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tenant_id = models.UUIDField(db_index=True)
    kind = models.CharField(max_length=16)  # category / policy
    code = models.CharField(max_length=50)
    name = models.CharField(max_length=100)
    revision = models.PositiveIntegerField(default=1)
    enabled = models.BooleanField(default=True)
    data = models.JSONField(default=dict)
    creator_id = models.UUIDField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['tenant_id', 'kind', 'code', 'revision'], name='timing_rule_revision')]


class TicketTimingEvent(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tenant_id = models.UUIDField(db_index=True)
    ticket_id = models.UUIDField(db_index=True)
    sn = models.CharField(max_length=32)
    workflow_id = models.UUIDField()
    version_id = models.UUIDField(null=True)
    source_id = models.UUIDField(null=True)
    target_id = models.UUIDField(null=True)
    history_id = models.UUIDField(unique=True, null=True)
    action = models.CharField(max_length=50)
    operator = models.CharField(max_length=100, default='')
    occurred_at = models.DateTimeField()
    recorded_at = models.DateTimeField(auto_now_add=True)
    sla_processed_at = models.DateTimeField(null=True, db_index=True)


class TicketNodeVisit(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tenant_id = models.UUIDField(db_index=True)
    ticket_id = models.UUIDField(db_index=True)
    sn = models.CharField(max_length=32)
    workflow_id = models.UUIDField(db_index=True)
    version_id = models.UUIDField(null=True)
    node_id = models.UUIDField()
    node_name = models.CharField(max_length=200)
    node_type = models.CharField(max_length=32, default='')
    workflow_name = models.CharField(max_length=200, default='')
    category = models.CharField(max_length=50)
    category_name = models.CharField(max_length=100)
    ordinal = models.PositiveIntegerField(default=1)
    entered_at = models.DateTimeField(db_index=True)
    left_at = models.DateTimeField(null=True, db_index=True)
    exit_reason = models.CharField(max_length=50, default='')
    raw_seconds = models.FloatField(null=True)
    quality = models.CharField(max_length=24, default='recorded')
    context = models.JSONField(default=dict)
    policy = models.JSONField(default=dict)
    dirty = models.BooleanField(default=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['tenant_id', 'ticket_id', 'node_id'], condition=models.Q(left_at__isnull=True), name='timing_one_open_visit')]


class TicketAssignmentSpan(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tenant_id = models.UUIDField(db_index=True)
    visit = models.ForeignKey(TicketNodeVisit, on_delete=models.CASCADE, related_name='assignments')
    user_id = models.UUIDField()
    assigned_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True)
    completed = models.BooleanField(default=False)
    origins = models.JSONField(default=dict)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['visit', 'user_id'], condition=models.Q(ended_at__isnull=True), name='timing_one_assignment')]


class TicketVisitMetric(models.Model):
    visit = models.OneToOneField(TicketNodeVisit, primary_key=True, on_delete=models.CASCADE)
    tenant_id = models.UUIDField(db_index=True)
    raw_seconds = models.FloatField(default=0)
    service_seconds = models.FloatField(default=0)
    excluded_seconds = models.FloatField(default=0)
    active_fill_seconds = models.FloatField(default=0)
    held_seconds = models.FloatField(default=0)
    effective_seconds = models.FloatField(default=0)
    calculated_at = models.DateTimeField()
    final = models.BooleanField(default=False)
    rule_version = models.PositiveIntegerField(default=1)
    policy = models.JSONField(default=dict)


class TicketDailyMetric(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tenant_id = models.UUIDField(db_index=True)
    day = models.DateField(db_index=True)
    bucket = models.CharField(max_length=64)
    dimensions = models.JSONField(default=dict)
    entered = models.PositiveIntegerField(default=0)
    departed = models.PositiveIntegerField(default=0)
    repeated = models.PositiveIntegerField(default=0)
    backlog = models.PositiveIntegerField(default=0)
    raw_seconds = models.FloatField(default=0)
    service_seconds = models.FloatField(default=0)
    completed_raw_seconds = models.FloatField(default=0)
    completed_service_seconds = models.FloatField(default=0)
    active_fill_seconds = models.FloatField(default=0)
    held_seconds = models.FloatField(default=0)
    effective_seconds = models.FloatField(default=0)
    calculated_at = models.DateTimeField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=['tenant_id', 'day', 'bucket'], name='timing_daily_bucket')]


class TicketFillSession(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tenant_id = models.UUIDField(db_index=True)
    user_id = models.UUIDField()
    workflow_id = models.UUIDField()
    version_id = models.UUIDField()
    ticket_id = models.UUIDField(null=True, db_index=True)
    visit = models.ForeignKey(TicketNodeVisit, null=True, on_delete=models.DO_NOTHING, db_constraint=False)
    opened_at = models.DateTimeField()
    last_seen_at = models.DateTimeField()
    last_credited_at = models.DateTimeField(null=True)
    submitted_at = models.DateTimeField(null=True)
    active_seconds = models.FloatField(default=0)
    sequence = models.PositiveIntegerField(default=0)
    quality = models.CharField(max_length=24, default='estimated')


class TimingJob(models.Model):
    tenant_id = models.UUIDField(primary_key=True)
    enabled = models.BooleanField(default=True)
    interval_minutes = models.PositiveIntegerField(default=60)
    use_latest_rules = models.BooleanField(default=False)
    next_run_at = models.DateTimeField(null=True)
    state = models.CharField(max_length=20, default='idle')
    task_id = models.CharField(max_length=100, default='')
    started_at = models.DateTimeField(null=True)
    finished_at = models.DateTimeField(null=True)
    error = models.CharField(max_length=500, default='')
    result = models.JSONField(default=dict)
