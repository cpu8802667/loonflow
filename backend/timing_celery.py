"""Dedicated statistics scheduler: never schedules notification or hook jobs."""
from tasks import app

app.conf.beat_schedule = {'ticket-timing-dispatch': {
    'task': 'tasks.ticket_timing_dispatch', 'schedule': 60.0, 'options': {'queue': 'loonflow_statistics'}},
    'ticket-sla-dispatch': {'task': 'tasks.ticket_sla_dispatch', 'schedule': 60.0, 'options': {'queue': 'loonflow_sla'}}}
