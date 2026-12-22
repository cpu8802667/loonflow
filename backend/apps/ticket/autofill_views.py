from django.core.exceptions import ObjectDoesNotExist, ValidationError
from apps.loon_base_view import BaseView
from service.ticket.autofill import autofill
from service.exception.custom_common_exception import CustomCommonException
from service.format_response import api_response


class TicketAutofillView(BaseView):
    def get(self, request):
        try:
            data = autofill(request.META['HTTP_TENANTID'], request.META['HTTP_USERID'], request.META['HTTP_APPNAME'],
                request.GET.get('workflow_id'), request.GET.get('version_id'), request.GET.get('source_id'),
                request.GET.get('keyword', ''), request.GET.get('page', 1))
            return api_response(0, '', data)
        except (CustomCommonException, ValidationError, ObjectDoesNotExist, ValueError, TypeError) as exc:
            return api_response(-1, str(exc), {})
