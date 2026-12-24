import hashlib
import json
import time
import uuid

from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import transaction
from django.utils import timezone

from apps.account.models import User
from apps.manage.models import IdentitySource, IdentityLink, DirectoryRun
from .directory import cache, mapped, read


def trusted_user(source, values, data):
    strategy = source.config.get("match")
    users = User.objects.filter(tenant_id=source.tenant_id, type="normal", is_active=True)
    if (
        strategy == "email"
        and source.kind == "oidc"
        and data.get("email_verified") is True
        and (values.get("email") and values["email"] == data.get("email"))
    ):
        users = users.filter(email__iexact=values["email"])
    elif strategy == "employee" and values.get("employee") and source.kind != "oidc":
        users = users.filter(
            identitylink__profile__employee=values["employee"],
            identitylink__source__tenant_id=source.tenant_id,
        )
    else:
        return None
    ids = list(users.values_list("id", flat=True).distinct()[:2])
    if len(ids) > 1:
        raise ValueError
    if ids:
        user = users.get(pk=ids[0]) if strategy == "email" else User.objects.get(pk=ids[0])
        if user.role.exists() or user.identitylink_set.filter(source=source).exists():
            raise ValueError
        return user


def apply_identity(source, subject, data, batch=False):
    values, active = mapped(source, data)
    link = IdentityLink.objects.select_for_update().filter(source=source, subject=subject).first()
    if not link and active:
        match = trusted_user(source, values, data)
        if match:
            link = IdentityLink(source=source, subject=subject, user=match)
    if link:
        user = User.objects.select_for_update().get(pk=link.user_id, tenant_id=source.tenant_id)
        link.missing = 0
        if not active:
            if user.type == "normal" and batch:
                if user.is_active:
                    user.is_active = False
                    user.label = {**(user.label or {}), "auth_version": uuid.uuid4().hex}
                    user.save(update_fields=["is_active", "label"])
                link.blocked = True
                link.save()
            return None
        if link.blocked or not user.is_active or user.type != "normal":
            link.save(update_fields=["missing"])
            return None
    elif not active or not source.config.get("create"):
        return None
    else:
        user = User(type="normal", tenant_id=source.tenant_id, creator_id=source.creator_id, lang="zh-cn")
        user.set_unusable_password()
    profile = {}
    for f in source.config["fields"]:
        k = f["target"]
        value = values[k]
        mode = f.get("mode", "ignore_empty")
        old = (
            getattr(user, k)
            if k in ("name", "alias", "email", "phone")
            else (link.profile if link else {}).get(k)
        )
        if (
            mode == "never"
            or (link and mode == "on_create")
            or (old and mode == "only_empty")
            or (mode == "ignore_empty" and not value)
        ):
            value = old or ""
        if k in ("name", "alias", "email", "phone"):
            setattr(user, k, value)
        else:
            profile[k] = value
    validate_email(user.email)
    if not user.name or User.objects.filter(email__iexact=user.email).exclude(id=user.pk).exists():
        raise ValueError
    if source.kind == "oidc" and (not link or user.email != link.user.email):
        if data.get("email_verified") is not True or user.email != data.get("email"):
            raise ValueError
    user.save()
    link = link or IdentityLink(source=source, user=user, subject=subject)
    if source.kind in ("ldap", "ad"):
        profile["_dn"] = data.get("dn", "")
        profile["_manager"] = link.profile.get("_manager", "")
    link.profile = profile
    link.save()
    return user


def digest(source, rows):
    return hashlib.sha256(json.dumps([str(source.revision), rows], sort_keys=True).encode()).hexdigest()


@transaction.atomic
def reconcile(source, rows, mark, preview=False):
    source = IdentitySource.objects.select_for_update().get(pk=source.pk, revision=source.revision)
    links = {x.subject: x for x in source.identitylink_set.select_related("user").all()}
    missing = set() if mark.get("delta") else links.keys() - rows.keys()
    disabled = {key for key, data in rows.items() if not mapped(source, data)[1]}
    eligible = {k for k, v in links.items() if v.user.type == "normal" and v.user.is_active}
    stop = eligible & (disabled | {k for k in missing if links[k].missing >= 1})
    guarded = (not rows and not mark.get("delta")) or len(stop) >= 50 or len(stop) * 20 > len(eligible)
    result = dict(
        total=len(rows),
        missing=len(missing),
        disabled=len(stop),
        guarded=guarded,
        delta=bool(mark.get("delta")),
        success=0,
        failed=0,
        skipped=0,
    )
    if preview:
        created = updated = bound = 0
        conflicts = []
        addresses = set()
        for key in rows.keys() - disabled:
            fields, _ = mapped(source, rows[key])
            if key in links:
                updated += 1
                continue
            try:
                if trusted_user(source, fields, rows[key]):
                    bound += 1
                    continue
                if not source.config.get("create"):
                    result["skipped"] += 1
                    continue
                address = fields.get("email", "").lower()
                validate_email(address)
                if (
                    not fields.get("name")
                    or address in addresses
                    or User.objects.filter(email__iexact=address).exists()
                ):
                    raise ValueError
                addresses.add(address)
                created += 1
            except (ValueError, ValidationError):
                conflicts.append(key)
        if source.config.get("departments") or source.config.get("managers"):
            examples = []
            for key in sorted(rows.keys() - disabled):
                if key not in links and not source.config.get("create"):
                    continue
                fields, _ = mapped(source, rows[key])
                examples.append(
                    dict(
                        name=fields.get("name"),
                        department=fields.get("department", ""),
                        manager=fields.get("manager", ""),
                    )
                )
                if len(examples) >= 10:
                    break
            result["organization"] = examples
        result.update(
            created=created,
            updated=updated,
            bound=bound,
            conflicts=len(conflicts),
            samples=conflicts[:10],
            guarded=bool(guarded or conflicts),
        )
        return result
    if guarded:
        return result
    for k in missing:
        link = links[k]
        link.missing += 1
        link.save(update_fields=["missing"])
    for key, data in rows.items():
        if apply_identity(source, key, data, True):
            result["success"] += 1
        else:
            result["skipped"] += 1
    for k in missing & stop:
        link = links[k]
        user = User.objects.select_for_update().get(
            id=link.user_id, type="normal", tenant_id=source.tenant_id
        )
        user.is_active = False
        user.label = {**(user.label or {}), "auth_version": uuid.uuid4().hex}
        user.save(update_fields=["label", "is_active"])
        link.blocked = True
        link.save()
    from .organization import organize

    organize(source, rows.keys() - disabled, result)
    now = time.time()
    source.checkpoint = dict(mark, last=now, full=source.checkpoint["full"] if mark.get("delta") else now)
    source.save(update_fields=["checkpoint"])
    return result


def sync(pk, revision, manual=False):
    with cache().lock("directory:" + pk, timeout=1800, blocking_timeout=0):
        source = IdentitySource.objects.filter(kind__in=["ad", "ldap"]).get(pk=pk, revision=revision)
        cp = source.checkpoint
        if not source.label.get("approved"):
            return
        if not manual and (
            not source.scheduled
            or time.time() - cp.get("last", 0) < 60 * int(source.config.get("minutes", 30))
        ):
            return
        run = DirectoryRun.objects.create(source=source)
        rows = {}
        try:
            delta = not manual and time.time() - cp.get("full", 0) < 86400
            rows, mark = read(source, cursor=cp if delta else {})
            run.result = reconcile(source, rows, mark)
        except Exception as exc:
            run.result = dict(error=type(exc).__name__, total=len(rows), failed=len(rows), success=0)
            raise
        finally:
            run.finished = timezone.now()
            run.save()
