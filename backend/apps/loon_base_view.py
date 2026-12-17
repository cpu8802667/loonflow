import logging
import simplejson
from django.views import View
from schema import SchemaError

from service.format_response import api_response

logger = logging.getLogger('django')


class BaseView(View):
    """
    base view for params validate
    """
    def dispatch(self, request, *args, **kwargs):
        from service.permission.menu_permission import check_request, protect_account_changes, protect_tenant_targets
        from service.exception.custom_common_exception import CustomCommonException
        from django.core.exceptions import ValidationError
        try:
            check_request(request, type(self).__name__)
            protect_tenant_targets(request, type(self).__name__, kwargs)
            protect_account_changes(request, type(self).__name__, kwargs)
        except CustomCommonException as exc:
            return api_response(-1, str(exc), {})
        except (ValidationError, ValueError, TypeError):
            return api_response(-1, '请求参数格式无效', {})
        # Try to dispatch to the right method; if a method doesn't exist,
        # defer to the error handler. Also defer to the error handler if the
        # request method isn't on the approved list.
        if request.method.lower() in self.http_method_names:
            handler = getattr(self, request.method.lower(), self.http_method_not_allowed)
        else:
            handler = self.http_method_not_allowed
        request_method = request.method.lower()
        meth_schema = getattr(self, request.method.lower() + '_schema', None)
        if meth_schema:
            if request_method in ['post', 'patch', 'put', 'delete']:
                json_dict = simplejson.loads(request.body)
            else:
                request_data_dict = dict(request.GET)
                json_dict = dict()
                for key, value in request_data_dict.items():
                    json_dict[key] = ','.join(value)

            try:
                meth_schema.validate(json_dict)
            except SchemaError as Se:
                logger.error('111111')
                logger.error(Se)
                return api_response(-1, 'Request data is invalid:{}'.format(str(Se)), {})
            except Exception as e:
                logger.error('2222')
                logger.error(e)
                return api_response(-1, 'Internal Server Error', {})
        return handler(request, *args, **kwargs)
