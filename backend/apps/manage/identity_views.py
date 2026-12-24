import json
from django.http import HttpResponseRedirect
from django.views.decorators.csrf import csrf_exempt
from service.manage import enterprise
import secrets
import re
import uuid

from django.db import transaction
from django.views import View

from apps.account.models import User
from apps.manage.models import IdentitySource, IdentityLink
from service.account.account_user_service import AccountUserService
from service.format_response import api_response
from service.manage.directory import cache, cipher, read, mapped, secret
from service.manage.federation import begin, discover, exchange
from service.manage.identities import apply_identity, reconcile, digest
from service.permission.menu_permission import has_permission


@transaction.atomic
def issue(source, subject, data):
    source = IdentitySource.objects.select_for_update().get(
        id=source.id, revision=source.revision, enabled=True
    )
    user = apply_identity(source, subject, data)
    if not user:
        raise ValueError
    ok, token = AccountUserService.get_user_jwt(user.email)
    if not ok:
        raise ValueError
    return {"jwt": token}


def finish_oidc(binding, code, nonce, verifier):
    source = IdentitySource.objects.get(
        tenant_id=binding["tenant"],
        id=binding["source"],
        enabled=True,
        revision=binding["revision"],
        kind="oidc",
    )
    claims, _ = exchange(source.config, secret(source), code, nonce, verifier)
    return issue(source, claims["sub"], claims)


class ExternalLogin(View):
    def get(self, request):
        sources = IdentitySource.objects.filter(tenant_id=request.META["HTTP_TENANTID"], enabled=True)
        return api_response(
            0,
            "",
            {
                "items": [
                    dict(
                        id=s.id,
                        name=s.name,
                        kind=s.kind,
                        auto=s.kind == "oidc" and bool(s.config.get("auto")),
                    )
                    for s in sources.order_by("position")
                ]
            },
        )

    def post(self, request):
        try:
            body = json.loads(request.body)
            if body.get("enterprise"):
                key = "enterprise-code:" + body["enterprise"]
                with cache().pipeline() as pipe:
                    raw, _ = pipe.get(key).delete(key).execute()
                browser, result = json.loads(raw)
                if not secrets.compare_digest(browser, request.COOKIES["lf_enterprise"]):
                    raise ValueError
                return api_response(0, "", result)
            source = IdentitySource.objects.get(
                tenant_id=request.META["HTTP_TENANTID"], enabled=True, pk=body["id"]
            )
            if source.kind in ("cas", "saml"):
                return enterprise.begin_login(source)
            if source.kind == "oidc":
                return begin(
                    source.config,
                    dict(tenant=str(source.tenant_id), source=str(source.id), revision=str(source.revision)),
                )
            if not body.get("login") or not body.get("password"):
                raise ValueError
            key = f"directory-login:{source.id}:{request.META.get('REMOTE_ADDR')}"
            redis = cache()
            if redis.incr(key) == 1:
                redis.expire(key, 60)
            if int(redis.get(key) or 0) > 20:
                raise ValueError
            rows, _ = read(source, body["login"], body["password"])
            uid, data = next(iter(rows.items()))
            return api_response(0, "", issue(source, uid, data))
        except Exception:
            return api_response(-1, "登录失败，请检查账号、密码、身份绑定或认证服务状态", {})


class Sources(View):
    def dispatch(self, request, *args, **kwargs):
        self.tenant = request.META.get("HTTP_TENANTID")
        self.actor = request.META.get("HTTP_USERID")
        if (
            request.path != "/api/v1.0/manage/identity_sources"
            or not request.META.get("HTTP_AUTHORIZATION")
            or request.META.get("HTTP_APPNAME") != "loonflow"
            or not has_permission(self.tenant, self.actor, "setting_authentication")
        ):
            return api_response(-1, "无管理权限", {})
        self.sources = IdentitySource.objects.filter(tenant_id=self.tenant)
        try:
            return super().dispatch(request, *args, **kwargs)
        except Exception as exc:
            return api_response(-1, "操作失败，请检查参数、连接和身份冲突（" + type(exc).__name__ + "）", {})

    def get(self, request):
        return api_response(
            0,
            "",
            dict(
                items=[
                    dict(
                        id=s.pk,
                        name=s.name,
                        kind=s.kind,
                        enabled=s.enabled,
                        scheduled=s.scheduled,
                        position=s.position,
                        revision=s.revision,
                        config=json.dumps(s.config, ensure_ascii=False),
                        runs=list(
                            s.directoryrun_set.order_by("-started").values("started", "finished", "result")[
                                :10
                            ]
                        ),
                    )
                    for s in self.sources.order_by("position")
                ]
            ),
        )

    def post(self, request):
        b = json.loads(request.body)
        action = b["action"]
        s = (
            self.sources.get(pk=b["id"], revision=b["revision"])
            if b.get("id")
            else IdentitySource(tenant_id=self.tenant, creator_id=self.actor, kind=b["kind"])
        )
        if action in ("departures", "handover"):
            from service.manage.organization import departures, handover, history

            if not User.objects.filter(pk=self.actor, tenant_id=self.tenant, type="admin").exists():
                raise PermissionError
            if action == "departures":
                return api_response(0, "", dict(items=departures(s), history=history(s)))
            result = handover(s, self.actor, b["owner"], b["recipient"])
            return api_response(0, "", dict(result, history=history(s)))
        if action == "save":
            c = json.loads(b["config"])
            if not b["name"].strip() or s.kind not in ("ad", "ldap", "oidc", "saml", "cas"):
                raise ValueError
            if any(c.get(k) or s.config.get(k) for k in ("departments", "managers", "managerApproval")):
                if (
                    s.kind not in ("ad", "ldap")
                    or not User.objects.filter(pk=self.actor, tenant_id=self.tenant, type="admin").exists()
                ):
                    raise PermissionError
                fields = {f["target"] for f in c["fields"]}
                if (c.get("departments") and "department" not in fields) or (
                    c.get("managers") and "manager" not in fields
                ):
                    return api_response(-1, "请先映射部门或主管字段", {})
            federated = s.kind in ("cas", "saml")
            if federated:
                enterprise.validate(s.kind, c)
                if (
                    c.get("match")
                    or not User.objects.filter(pk=self.actor, tenant_id=self.tenant, type="admin").exists()
                ):
                    raise PermissionError
            elif s.kind == "oidc":
                if (
                    not c["issuer"].startswith("https://")
                    or not c["client"]
                    or not re.fullmatch(
                        r"https://[^/]+/signIn|http://(?:localhost|127\.0\.0\.1)(?::\d+)?/signIn",
                        c["redirect"],
                    )
                ):
                    raise ValueError
            elif not c["hosts"] or not c["bind"] or not c["base"] or not 1 <= int(c["minutes"]) <= 1440:
                raise ValueError
            if (
                c.get("match")
                and not User.objects.filter(pk=self.actor, tenant_id=self.tenant, type="admin").exists()
            ):
                raise PermissionError
            if c.get("match") == "employee" and not any(
                f["target"] == "employee" and f.get("op", "copy") == "copy" and not f.get("default")
                for f in c["fields"]
            ):
                raise ValueError
            targets = [f["target"] for f in c["fields"]]
            if len(set(targets)) != len(targets) or not {"email", "name"}.issubset(targets):
                raise ValueError
            if any(not rule["values"].strip() for rule in c["rules"]):
                raise ValueError
            if any(
                not re.fullmatch("[a-zA-Z0-9.,_-]+", r["attr"])
                for r in c["fields"] + c["rules"]
                if r.get("op") != "constant"
            ):
                raise ValueError
            if any(k.lower() in ("password", "secret", "credential") for k in c):
                raise ValueError
            endpoints = ("issuer", "client", "hosts", "port", "starttls", "ca", "bind")
            if (
                not federated
                and s.config
                and any(s.config.get(k) != c.get(k) for k in endpoints)
                and not b.get("secret")
            ):
                return api_response(-1, "连接地址或凭据配置已变化，请重新填写密钥或密码", {})
            if b.get("secret"):
                s.credential = cipher().encrypt(b["secret"].encode()).decode()
            if not federated and not s.credential:
                raise ValueError
            with transaction.atomic():
                if b.get("id"):
                    self.sources.select_for_update().get(pk=s.id, revision=s.revision)
                    if s.identitylink_set.exists() and any(
                        c.get(k) != s.config.get(k) for k in ("issuer", "client", "hosts", "entity")
                    ):
                        return api_response(-1, "已绑定身份，更换身份平台请新建认证源", {})
                if s.config != c or b.get("secret"):
                    s.scheduled = False
                    s.checkpoint = {}
                    s.label = {}
                s.config, s.name, s.enabled, s.position = c, b["name"], bool(b["enabled"]), int(b["position"])
                s.revision = uuid.uuid4()
                s.save()
            return api_response(0, "", dict(id=s.id))
        if action == "bind":
            if not User.objects.filter(pk=self.actor, tenant_id=self.tenant, type="admin").exists():
                raise PermissionError
            user = User.objects.get(tenant_id=self.tenant, type="normal", email=b["email"], is_active=True)
            if not b["subject"].strip():
                raise ValueError
            IdentityLink.objects.create(source=s, subject=b["subject"].strip(), user=user)
            return api_response(0, "", {})
        if s.kind in ("cas", "saml"):
            enterprise.validate(s.kind, s.config)
            return api_response(0, "", dict(callback=enterprise.callback()))
        if s.kind == "oidc":
            discover(s.config)
            return api_response(0, "", dict(issuer=s.config["issuer"]))
        if action == "ous":
            return api_response(0, "", dict(ous=list(read(s, ous=True)[0])))
        if action == "test":
            rows, _ = read(s, b.get("login", ""), b.get("password") or None)
            return api_response(
                0,
                "",
                dict(
                    total=len(rows),
                    samples=[dict(subject=k, mapping=mapped(s, v)) for k, v in list(rows.items())[:10]],
                ),
            )
        if action == "preview":
            rows, mark = read(s, cursor={})
            result = reconcile(s, rows, mark, preview=True)
            cache().delete("preview:" + str(s.revision))
            if not result["guarded"]:
                cache().setex("preview:" + str(s.revision), 600, digest(s, rows))
            return api_response(0, "", result)
        if action == "stop":
            self.sources.filter(pk=s.pk, revision=s.revision).update(scheduled=False, revision=uuid.uuid4())
            return api_response(0, "", {})
        if action in ("sync", "schedule"):
            if not s.label.get("approved"):
                rows, mark = read(s, cursor={})
                if reconcile(s, rows, mark, preview=True)["guarded"]:
                    return api_response(-1, "触发同步保护，请重新预览并处理冲突", {})
                if cache().get("preview:" + str(s.revision)) != digest(s, rows).encode():
                    return api_response(-1, "请先预览同步，数据变化或超过十分钟需重新预览", {})
                self.sources.filter(pk=s.pk, revision=s.revision).update(label={"approved": True})
            if action == "schedule":
                self.sources.filter(pk=s.pk, revision=s.revision).update(scheduled=True)
            else:
                from tasks import directory_sync

                directory_sync.apply_async(
                    args=[str(s.id), str(s.revision), True], queue="loonflow_auth_sync"
                )
            return api_response(0, "", {})
        raise ValueError


@csrf_exempt
def enterprise_callback(request):
    try:
        source, subject, attrs = enterprise.finish(request)
        result = issue(source, subject, attrs)
        code = secrets.token_urlsafe(32)
        cache().setex("enterprise-code:" + code, 60, json.dumps([request.COOKIES["lf_enterprise"], result]))
        return HttpResponseRedirect("/signIn?enterprise=" + code)
    except Exception:
        return HttpResponseRedirect("/signIn?local=1&enterpriseError=1")
