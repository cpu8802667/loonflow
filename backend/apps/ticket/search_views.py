from django.core.exceptions import ValidationError
from apps.loon_base_view import BaseView
from service.ticket.ticket_search import search_fields
from service.exception.custom_common_exception import CustomCommonException
from service.format_response import api_response


class TicketSearchFieldsView(BaseView):
    def get(self, request):
        try:
            data = search_fields(request.META['HTTP_TENANTID'], request.META['HTTP_USERID'], request.META['HTTP_APPNAME'],
                request.GET.get('workflow_id'), request.GET.get('category', 'duty'), request.GET.get('version_id'))
            return api_response(0, '', data)
        except (CustomCommonException, ValidationError, ValueError, TypeError) as exc:
            return api_response(-1, str(exc), {})
