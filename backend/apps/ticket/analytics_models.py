import uuid
from django.db import models


class AnalysisReport(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tenant_id = models.UUIDField(db_index=True)
    owner_id = models.UUIDField()
    name = models.CharField(max_length=100)
    visibility = models.CharField(max_length=16, default='personal')
    team_id = models.UUIDField(null=True)
    config = models.JSONField(default=dict)
    revision = models.PositiveIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class Improvement(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tenant_id = models.UUIDField(db_index=True)
    creator_id = models.UUIDField()
    owner_id = models.UUIDField()
    name = models.CharField(max_length=100)
    problem = models.TextField()
    target = models.CharField(max_length=1000)
    deadline = models.DateField()
    state = models.CharField(max_length=16, default='plan')
    report = models.ForeignKey(AnalysisReport, null=True, on_delete=models.SET_NULL)
    config = models.JSONField(default=dict)
    baseline = models.JSONField(default=dict)
    check_result = models.JSONField(default=dict)
    revision = models.PositiveIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class ImprovementEvent(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tenant_id = models.UUIDField(db_index=True)
    improvement = models.ForeignKey(Improvement, related_name='events', on_delete=models.PROTECT)
    actor_id = models.UUIDField()
    operation = models.CharField(max_length=16)
    note = models.TextField()
    evidence = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)
