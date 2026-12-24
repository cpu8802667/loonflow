import uuid
from django.db import transaction
from apps.account.models import User, Dept, UserDept, LeaveTakeoverAudit
from service.account.leave_takeover import preview_count, transfer


def organize(source, subjects, result):
    config, tenant = source.config, source.tenant_id
    if not (config.get("departments") or config.get("managers")):
        return
    leader = None
    if config.get("departments") and config.get("leader"):
        leader = User.objects.get(tenant_id=tenant, is_active=True, email__iexact=config["leader"])
    links = list(
        source.identitylink_set.filter(
            user__tenant_id=tenant, user__is_active=True, blocked=False
        ).select_related("user")
    )
    lookup = {}
    for link in links:
        for attr in (link.profile.get("_dn"), link.user.email):
            if attr:
                key = attr.casefold()
                lookup[key] = link.user_id if key not in lookup else None
    result.update(departments=0, managers=0, unresolved=0)
    for link in links:
        if config.get("managers"):
            raw = link.profile.get("manager", "")
            manager = lookup.get(raw.casefold())
            if manager and manager != link.user_id:
                result["managers"] += 1
            else:
                manager = None
                result["unresolved"] += int(bool(raw))
            if link.profile.get("_manager") != (str(manager) if manager else ""):
                link.profile["_manager"] = str(manager) if manager else ""
                link.save(update_fields=["profile"])
        path = link.profile.get("department", "")
        if not config.get("departments") or not path or link.subject not in subjects:
            continue
        parts = [part.strip() for part in path.split("/")]
        if len(parts) > 16 or any(not part or len(part) > 50 for part in parts):
            raise ValueError("invalid department path")
        parent = uuid.UUID(int=0)
        for name in parts:
            query = Dept.objects.filter(tenant_id=tenant, parent_dept_id=parent, name=name)
            if leader:
                dept, _ = query.get_or_create(
                    defaults=dict(
                        tenant_id=tenant,
                        parent_dept_id=parent,
                        name=name,
                        leader=leader,
                        creator_id=source.creator_id,
                        label={"directory": str(source.pk)},
                    )
                )
            else:
                dept = query.get()
            parent = dept.pk
        memberships = UserDept.objects.filter(tenant_id=tenant, user_id=link.user_id)
        memberships.exclude(dept=dept).filter(is_primary=True).update(is_primary=False)
        memberships.filter(label__directory=str(source.pk)).exclude(dept=dept).delete()
        membership, created = memberships.get_or_create(
            tenant_id=tenant,
            user_id=link.user_id,
            dept=dept,
            defaults=dict(label={"directory": str(source.pk)}, creator_id=source.creator_id),
        )
        if not membership.is_primary:
            membership.is_primary = True
            membership.save(update_fields=["is_primary"])
        result["departments"] += 1


def history(source):
    records = (
        LeaveTakeoverAudit.objects.filter(
            tenant_id=source.tenant_id,
            operation="departure",
            user_id__in=source.identitylink_set.values("user_id"),
        )
        .select_related("user")
        .order_by("-created_at")[:20]
    )
    people = {
        str(user.id): user.email
        for user in User.objects.filter(
            tenant_id=source.tenant_id,
            id__in=[uid for row in records for uid in [row.creator_id, row.details.get("recipient")] if uid],
        )
    }
    return [
        dict(
            time=row.created_at,
            owner=row.user.email,
            recipient=people.get(row.details.get("recipient"), "—"),
            actor=people.get(str(row.creator_id), "—"),
            count=len(row.details["assignments"]),
        )
        for row in records
    ]


def departures(source):
    return [
        dict(
            id=u.pk,
            email=u.email,
            name=u.name,
            pending=preview_count(source.tenant_id, u.pk),
            manager=(
                User.objects.filter(
                    tenant_id=source.tenant_id, is_active=True, id=link.profile.get("_manager") or None
                )
                .values_list("email", flat=True)
                .first()
                or ""
                if source.config.get("managers")
                else ""
            ),
        )
        for link in source.identitylink_set.filter(
            blocked=True, user__tenant_id=source.tenant_id, user__is_active=False, user__type="normal"
        ).select_related("user")
        for u in [link.user]
    ]


@transaction.atomic
def handover(source, actor, uid, email):
    tenant = source.tenant_id
    owner = User.objects.select_for_update().get(pk=uid, tenant_id=tenant, is_active=False, type="normal")
    source.identitylink_set.get(blocked=True, user=owner)
    recipient = User.objects.select_for_update().get(email__iexact=email, is_active=True, tenant_id=tenant)
    moved = transfer(tenant, owner.pk, uuid.uuid4(), actor, successor=recipient.pk)
    return dict(moved=moved, remaining=preview_count(tenant, owner.pk))
