import uuid
from django.db import models
from apps.loon_base_model import BaseCommonModel


class ComponentPolicy(BaseCommonModel):
    rules = models.JSONField(default=dict)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['tenant_id'], name='unique_component_policy_tenant')]


class Notification(BaseCommonModel):
    """
    notice config, need encrypt
    """
    NOTICE_TYPE_CHOICE = [
        ("dingtalk", "dingtalk"),
        ("wecom", "wecom"),
        ("feishu", "feishu"),
        ("hook", "hook")
    ]
    name = models.CharField("name", max_length=50, null=False, default="")
    description = models.CharField("description", max_length=200, null=False, default="")
    type = models.CharField("type", max_length=50, null=False, default="")
    extra = models.JSONField("extra", max_length=1000, null=False)


class BaseAuth(BaseCommonModel):
    """
    translate to english: base auth table for auth config, detail config is in wecom auth config or microsoft oidc auth config
    """
    AUTH_TYPE_CHOICE = [
        ("wecom", "wecom"),
        ("microsoft_oidc", "microsoft_oidc"),
    ]
    type = models.CharField("type", max_length=50, null=False, choices=AUTH_TYPE_CHOICE, help_text="Authentication type")
    is_enabled = models.BooleanField("is_enabled", null=False, default=False)
    description = models.CharField("description", max_length=500, null=False, default="", blank=True)


class WecomAuthConfig(BaseCommonModel):
    """
    base auth table for wecom auth config
    """
    base_auth = models.ForeignKey(BaseAuth, db_constraint=False, on_delete=models.DO_NOTHING, related_name="wecom_config")
    client_id = models.CharField("client_id", max_length=200, null=False, default="", help_text="Wecom Corp ID")
    client_secret = models.CharField("client_secret", max_length=500, null=False, default="", help_text="Wecom Corp Secret")
    redirect_uri = models.CharField("redirect_uri", max_length=500, null=False, default="")
    agent_id = models.CharField("agent_id", max_length=100, null=False, default="",
                                help_text="Agent ID")


class MicrosoftOidcAuthConfig(BaseCommonModel):
    """
    translate to english: base auth table for microsoft oidc auth config
    """
    base_auth = models.ForeignKey(BaseAuth, db_constraint=False, on_delete=models.DO_NOTHING, related_name="microsoft_oidc_config")
    client_id = models.CharField("client_id", max_length=200, null=False, default="", help_text="Application (client) ID")
    client_secret = models.CharField("client_secret", max_length=500, null=False, default="", help_text="Application Secret")
    redirect_uri = models.CharField("redirect_uri", max_length=500, null=False, default="", help_text="Redirect URI")
    azure_tenant_id = models.CharField("azure_tenant_id", max_length=200, null=False, default="", help_text="Directory (tenant) ID")


class IdentitySource(BaseCommonModel):
    name = models.CharField(max_length=80)
    kind = models.CharField(max_length=12)
    config = models.JSONField(default=dict)
    credential = models.TextField(default='')
    enabled = models.BooleanField(default=False)
    scheduled = models.BooleanField(default=False)
    position = models.IntegerField(default=0)
    revision = models.UUIDField(default=uuid.uuid4)
    checkpoint = models.JSONField(default=dict)


class IdentityLink(models.Model):
    source = models.ForeignKey(IdentitySource, on_delete=models.PROTECT)
    subject = models.CharField(max_length=512)
    user = models.ForeignKey('account.User', on_delete=models.PROTECT)
    profile = models.JSONField(default=dict)
    missing = models.PositiveIntegerField(default=0)
    blocked = models.BooleanField(default=False)

    class Meta:
        unique_together = [('source', 'subject'), ('source', 'user')]


class DirectoryRun(models.Model):
    source = models.ForeignKey(IdentitySource, on_delete=models.PROTECT)
    started = models.DateTimeField(auto_now_add=True)
    finished = models.DateTimeField(null=True)
    result = models.JSONField(default=dict)
