"""Time-bounded assignment delegation. Settings never grant administrative rights."""
import json
import uuid
from datetime import timedelta
from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from apps.account.models import User, Tenant, LeaveTakeover, LeaveTakeoverAudit
from service.exception.custom_common_exception import CustomCommonException


def redis_client():
    import redis
    return redis.Redis.from_url(settings.CELERY_BROKER_URL, socket_connect_timeout=0.2, socket_timeout=0.2)


def cache_key(tenant, user):
    return f'aioflow:leave:{tenant}:{user}'


def invalidate(tenant, user):
    try:
        redis_client().delete(cache_key(tenant, user))
    except Exception:
        pass  # The database remains authoritative when Redis is unavailable.


def resolve(tenant, ids):
    """One MGET plus one indexed DB query for misses; never follow delegation chains."""
    ids = list(dict.fromkeys(str(value) for value in ids if value))
    now = timezone.now(); entries = {}; missing = []
    try:
        cached = redis_client().mget([cache_key(tenant, user) for user in ids]) if ids else []
    except Exception:
        cached = [None] * len(ids)
    for user, raw in zip(ids, cached):
        try:
            if raw is None:
                missing.append(user)
            else:
                entries[user] = json.loads(raw)
        except (ValueError, TypeError):
            missing.append(user)
    rows = {str(row.user_id): row for row in LeaveTakeover.objects.filter(tenant_id=tenant, user_id__in=missing, enabled=True, ends_at__gt=now)}
    for user in missing:
        row = rows.get(user)
        entries[user] = {'delegate': str(row.delegate_id), 'start': row.starts_at.timestamp(), 'end': row.ends_at.timestamp()} if row else {}
    try:
        if missing:
            pipe = redis_client().pipeline()
            for user in missing:
                pipe.setex(cache_key(tenant, user), 30, json.dumps(entries[user]))
            pipe.execute()
    except Exception:
        pass
    candidates = {entry['delegate'] for entry in entries.values() if entry and entry['start'] <= now.timestamp() < entry['end']}
    valid = {str(user) for user in User.objects.filter(tenant_id=tenant, id__in=candidates, is_active=True).values_list('id', flat=True)}
    return {user: entry['delegate'] for user, entry in entries.items() if entry and entry['delegate'] in valid and entry['start'] <= now.timestamp() < entry['end']}


def replace_ids(tenant, ids, results=None):
    ids = list(dict.fromkeys(str(value) for value in ids if value))
    mapping = resolve(tenant, ids)
    result = dict(results or {})
    for source, target in mapping.items():
        if source in result:
            value = result.pop(source)
            # A completed vote is not changed; when two people collapse to one,
            # a completed vote already by that person remains completed.
            result[target] = result.get(target) or value
    return list(dict.fromkeys(mapping.get(user, user) for user in ids)), result, mapping


def apply_nodes(tenant, infos):
    from apps.workflow.models import Node as WorkflowNode
    human_nodes = {str(node.id) for node in WorkflowNode.objects.filter(tenant_id=tenant, id__in=[info['node_id'] for info in infos])
                   if node.type == 'normal' and node.props.get('assignee_type') != 'childticket'}
    for info in infos:
        if info.get('keep_previous') or str(info['node_id']) not in human_nodes:
            continue
        kind = info.get('target_assignee_type', info.get('assignee_type'))
        if kind not in ('users', 'user'):
            continue
        ids = info.get('target_assignee_list') or (info.get('assignee') or '').split(',')
        # Existing completed votes remain recorded under their original identity.
        completed = {key: value for key, value in (info.get('all_assignee_result') or {}).items() if value}
        ids, results, origins = replace_ids(tenant, [user for user in ids if user not in completed], {key: value for key, value in (info.get('all_assignee_result') or {}).items() if not value})
        info.update(target_assignee_list=ids, assignee=','.join(ids), all_assignee_result={**results, **completed})
        info['label'] = {**info.get('label', {}), 'leave_origins': origins}


def payload(row):
    if not row:
        return None
    now = timezone.now()
    return {'delegate_id': str(row.delegate_id), 'starts_at': row.starts_at.isoformat(), 'ends_at': row.ends_at.isoformat(),
            'note': row.note, 'transfer_existing': row.transfer_existing,
            'status': 'cancelled' if not row.enabled else 'expired' if row.ends_at <= now else 'scheduled' if row.starts_at > now else 'active',
            'revision': str(row.revision)}


def eligible_nodes(tenant, user):
    from apps.ticket.models import Node
    # TicketUser is indexed by ticket/user; avoid substring scans over large CSVs.
    from apps.ticket.models import User as TicketUser
    ticket_ids = TicketUser.objects.filter(tenant_id=tenant, user_id=user, as_assignee=True).values('ticket_id')
    return Node.objects.filter(tenant_id=tenant, ticket_id__in=ticket_ids, is_active=True, assignee_type__in=['users', 'user']).exclude(ticket__act_state__in=['finished', 'closed', 'force_closed'])


def preview_count(tenant, user):
    return len({node.ticket_id for node in eligible_nodes(tenant, user) if str(user) in (node.assignee or '').split(',')})


@transaction.atomic
def save(tenant, user, actor, data):
    # Serialize configuration changes within a tenant to reject overlapping chains.
    Tenant.objects.select_for_update().get(id=tenant)
    delegate = str(data.get('delegate_id', ''))
    if str(user) == delegate or not User.objects.filter(tenant_id=tenant, id=delegate, is_active=True).exists():
        raise CustomCommonException('请选择本组织其他可用用户作为接管人')
    start = parse_datetime(data.get('starts_at', '')); end = parse_datetime(data.get('ends_at', ''))
    if not start or not end or timezone.is_naive(start) or timezone.is_naive(end):
        raise CustomCommonException('请选择有效的开始、结束时间（包含时区）')
    if not timedelta(hours=2) <= end - start <= timedelta(days=7) or end <= timezone.now():
        raise CustomCommonException('接管时长最少2小时、最多7天，结束时间必须晚于当前时间')
    overlapping = LeaveTakeover.objects.filter(tenant_id=tenant, enabled=True, starts_at__lt=end, ends_at__gt=start).exclude(user_id=user)
    if overlapping.filter(Q(user_id=delegate) | Q(delegate_id=user)).exists():
        raise CustomCommonException('该时间段存在连续或循环接管，请调整接管人或时间')
    note = data.get('note', '')
    if not isinstance(note, str) or len(note) > 500 or not isinstance(data.get('transfer_existing', False), bool):
        raise CustomCommonException('接管说明最多500字，请检查待办移交选项')
    previous = LeaveTakeover.objects.filter(tenant_id=tenant, user_id=user).first()
    before = payload(previous)
    row, _ = LeaveTakeover.objects.update_or_create(tenant_id=tenant, user_id=user, defaults={
        'delegate_id': delegate, 'starts_at': start, 'ends_at': end, 'enabled': True, 'note': note,
        'revision': uuid.uuid4(), 'transfer_existing': data.get('transfer_existing', False), 'creator_id': actor})
    LeaveTakeoverAudit.objects.create(tenant_id=tenant, creator_id=actor, user_id=user, operation='save', details={'before': before, 'after': payload(row)})
    transaction.on_commit(lambda: invalidate(tenant, user))
    if row.transfer_existing:
        if start <= timezone.now():
            transfer(tenant, user, row.revision, actor)
        else:
            def enqueue():
                from tasks import leave_takeover_start
                leave_takeover_start.apply_async(args=[str(tenant), str(user), str(row.revision), str(actor)], eta=start, queue='loonflow')
            transaction.on_commit(enqueue)
    return row


@transaction.atomic
def cancel(tenant, user, actor):
    Tenant.objects.select_for_update().get(id=tenant)
    row = LeaveTakeover.objects.filter(tenant_id=tenant, user_id=user).first()
    if row:
        before = payload(row); row.enabled = False; row.revision = uuid.uuid4(); row.save()
        LeaveTakeoverAudit.objects.create(tenant_id=tenant, creator_id=actor, user_id=user, operation='cancel', details={'before': before})
    transaction.on_commit(lambda: invalidate(tenant, user))


def transfer(tenant, user, revision, actor, *, successor=None):
    from apps.ticket.models import Record, Node, User as TicketUser
    # Lock each ticket before touching assignments, using the same order as approvals.
    ticket_ids = sorted({str(node.ticket_id) for node in eligible_nodes(tenant, user)}, key=str)
    moved = []
    for ticket_id in ticket_ids:
        with transaction.atomic():
            Record.objects.select_for_update().get(tenant_id=tenant, id=ticket_id)
            if successor:
                target = str(successor)
            else:
                row = LeaveTakeover.objects.filter(tenant_id=tenant, user_id=user, revision=revision, enabled=True, starts_at__lte=timezone.now(), ends_at__gt=timezone.now(), transfer_existing=True).first()
                if not row or not User.objects.filter(tenant_id=tenant, id=row.delegate_id, is_active=True).exists():
                    continue
                target = str(row.delegate_id)
            for node in eligible_nodes(tenant, user).filter(ticket_id=ticket_id).select_related('node'):
                if node.node.type not in ('normal', 'start') or (node.node.type == 'start' and node.ticket.act_state != 'in_draft'):
                    continue
                ids = (node.assignee or '').split(',')
                if str(user) not in ids or (node.all_assignee_result or {}).get(str(user)):
                    continue
                if successor and (target in ids or target in (node.all_assignee_result or {})):
                    continue
                node.assignee = ','.join(dict.fromkeys(target if uid == str(user) else uid for uid in ids))
                results = dict(node.all_assignee_result or {})
                if str(user) in results:
                    value = results.pop(str(user)); results[target] = results.get(target) or value
                node.all_assignee_result = results
                origin = 'handover_origins' if successor else 'leave_origins'
                node.label = {**(node.label or {}), origin: {**(node.label or {}).get(origin, {}), str(user): target}}
                node.save()
                # Recompute memberships from all active nodes, preserving parallel duties.
                assignments = {}
                for current in Node.objects.filter(tenant_id=tenant, ticket_id=ticket_id, is_active=True, assignee_type__in=['users', 'user']):
                    for uid in (current.assignee or '').split(','):
                        if uid:
                            assignments.setdefault(uid, []).append(str(current.node_id))
                TicketUser.objects.filter(tenant_id=tenant, ticket_id=ticket_id).update(as_assignee=False, assignee_node_ids='')
                for uid, nodes in assignments.items():
                    TicketUser.objects.update_or_create(tenant_id=tenant, ticket_id=ticket_id, user_id=uid, defaults={'as_assignee': True, 'assignee_node_ids': ','.join(nodes)})
                moved.append({'ticket_id': ticket_id, 'node_id': str(node.node_id)})
                def notify(node_id=str(node.node_id), tid=ticket_id):
                    from tasks import flow_notification_task
                    flow_notification_task.apply_async(args=[str(tenant), tid, node_id], queue='loonflow')
                transaction.on_commit(notify, robust=True)
    if moved:
        LeaveTakeoverAudit.objects.create(tenant_id=tenant, user_id=user, creator_id=actor, operation='departure' if successor else 'transfer', details={'revision': str(revision), 'assignments': moved, 'recipient': str(target)})
    return len(moved)
