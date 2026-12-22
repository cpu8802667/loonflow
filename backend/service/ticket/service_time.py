"""Interval arithmetic shared by original timing reports and SLA tracking."""
from datetime import datetime, time, timedelta, timezone as dt_timezone
from zoneinfo import ZoneInfo
from service.ticket.timing_rules import business_seconds, minutes, stored_policy_data


def union(intervals):
    ordered = sorted((start.astimezone(dt_timezone.utc), end.astimezone(dt_timezone.utc)) for start, end in intervals if end > start)
    merged = []
    for start, end in ordered:
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def subtract(intervals, exclusions):
    remaining = union(intervals)
    for lower, upper in union(exclusions):
        next_intervals = []
        for start, end in remaining:
            if upper <= start or lower >= end:
                next_intervals.append((start, end))
            else:
                if start < lower:
                    next_intervals.append((start, lower))
                if upper < end:
                    next_intervals.append((upper, end))
        remaining = next_intervals
    return remaining


def service_seconds(intervals, policy):
    return sum(business_seconds(start, end, policy) for start, end in union(intervals))


def hold_intervals(tenant, ticket, end, visit_id=None, whole_only=False):
    from apps.ticket.sla_models import TicketHold
    from django.db.models import Q
    holds = TicketHold.objects.filter(tenant_id=tenant, ticket_id=ticket, started_at__lt=end)
    if whole_only:
        holds = holds.filter(scope='ticket')
    elif visit_id:
        holds = holds.filter(Q(visit_id=visit_id) | Q(scope='ticket'))
    return union((row.started_at, min(row.ended_at or end, end)) for row in holds)


def visit_time(visit, start, end, policy):
    if end <= start:
        return 0, 0, 0
    effective = subtract([(start, end)], hold_intervals(visit.tenant_id, visit.ticket_id, end, visit.id))
    raw = (end-start).total_seconds()
    elapsed = sum((upper-lower).total_seconds() for lower, upper in effective)
    return elapsed, max(0, raw-elapsed), service_seconds(effective, policy)


def add_service_seconds(start, seconds, policy):
    """Find a service deadline using the actual calendar, not elapsed-hour addition."""
    if seconds <= 0:
        return start
    data = policy.get('data') if 'data' in policy else stored_policy_data(policy['rule_id'])
    zone = ZoneInfo(data.get('timezone', 'Asia/Shanghai'))
    current = start.astimezone(dt_timezone.utc)
    day = current.astimezone(zone).date()
    for _ in range(3660):
        slots = data.get('exceptions', {}).get(day.isoformat())
        if slots is None:
            slots = data.get('slots', []) if day.weekday() in data.get('weekdays', []) else []
        base = datetime.combine(day, time(), zone)
        for low, high in slots:
            lower = max(current, (base+timedelta(minutes=minutes(low))).astimezone(dt_timezone.utc))
            upper = (base+timedelta(minutes=minutes(high))).astimezone(dt_timezone.utc)
            available = max(0, (upper-lower).total_seconds())
            if available >= seconds:
                return lower+timedelta(seconds=seconds)
            seconds -= available
        day += timedelta(days=1)
    return None
