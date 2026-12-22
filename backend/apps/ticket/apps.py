from django.apps import AppConfig


class TicketConfig(AppConfig):
    name = 'apps.ticket'
    verbose_name = '工单'

    def ready(self):
        from . import child_signals  # noqa: F401
        from . import timing_signals  # noqa: F401
