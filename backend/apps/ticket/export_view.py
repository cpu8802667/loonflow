import csv
import json
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo
from django.http import HttpResponse
from django.db.models import Q
from django.core.exceptions import ValidationError
from apps.account.models import User, Dept
from apps.loon_base_view import BaseView
from apps.ticket.models import CustomField
from apps.workflow.models import BasicInfo, Component
from service.exception.custom_common_exception import CustomCommonException
from service.format_response import api_response
from service.permission.menu_permission import has_permission
from service.ticket.analytics import visible_tickets
from service.ticket.ticket_search import SUPPORTED, ENDED, assigned_ticket_ids, safe_field_tickets

ZONE = ZoneInfo('Asia/Shanghai')
BASIC = dict(sn='工单编号 SN', title='工单标题', workflow='工作流', version='工作流版本',
             category='工单大类', state='工单状态', creator='创建人', created='创建时间', updated='更新时间', id='工单 ID')
STATES = {'in_draft':'草稿中','on-going':'处理中','on_going':'处理中','finished':'已办结',
          'closed':'已关闭','force_closed':'强制关闭','withdrawn':'已撤回','rejected':'已驳回'}


def cell(value):
    if isinstance(value, datetime):
        value = value.astimezone(ZONE).strftime('%Y-%m-%d %H:%M:%S')
    text = '' if value is None else str(value)
    if isinstance(value, str) and text.lstrip(' \t\r\n\ufeff').startswith(('=', '+', '-', '@')):
        return "'" + text
    return text


def report(request, data=None):
    tenant, user = request.META['HTTP_TENANTID'], request.META['HTTP_USERID']
    if request.META.get('HTTP_APPNAME') != 'loonflow' or not has_permission(tenant, user, 'ticket_export'):
        raise CustomCommonException('没有工单导出权限')
    scope = visible_tickets(tenant, user, request.META.get('HTTP_APPNAME','')).order_by()
    versions = {v.version_id:v for v in BasicInfo.objects.filter(tenant_id=tenant,
        version_id__in=scope.values('workflow_version_id')).select_related('version','ticket_category').order_by('name','-created_at')}
    if data is None:
        return api_response(0,'',dict(basic=[dict(id=k,name=v) for k,v in BASIC.items()],
            versions=[dict(id=str(k),workflow=str(v.workflow_id),name=v.name,version=v.version.name,category=str(v.ticket_category_id or ''),category_name=v.ticket_category.name if v.ticket_category_id else '')
                      for k,v in versions.items()]))
    if data.get('category'):
        scope = scope.filter(workflow_version_id__in=[k for k,v in versions.items() if str(v.ticket_category_id)==data['category']])
    if data.get('workflow'):
        scope = scope.filter(workflow_id=data['workflow'])
    if data.get('version'):
        scope = scope.filter(workflow_version_id=data['version'])
    if data.get('start') and data.get('end') and data['start'] > data['end']:
        raise ValueError('开始日期不能晚于结束日期')
    for key, lookup in [('start','created_at__gte'),('end','created_at__lt')]:
        if data.get(key):
            day = date.fromisoformat(data[key]) + timedelta(days=int(key=='end'))
            scope = scope.filter(**{lookup:datetime.combine(day,time.min,ZONE)})
    if data.get('state'):
        scope = scope.filter(act_state__in=['on-going','on_going'] if data['state']=='on-going' else [data['state']])
    selected = data.get('custom',[])
    if not isinstance(selected,list) or len(selected)>80:
        raise ValueError('单次最多选择 80 个自定义字段')
    fields = {}
    if selected or (data.get('preview') and data.get('include_fields', True)):
        active = set(scope.values_list('workflow_version_id',flat=True).distinct()) & versions.keys()
        excluded = {v:set() for v in active}
        for version, props in Component.objects.filter(tenant_id=tenant,version_id__in=active,
                type__in=['radio','select','checkbox']).values_list('version_id','props'):
            for rule in (props or {}).get('option_visibility',[]):
                excluded[version].update(rule.get('show_field_keys',[]))
        full_view = set(scope.filter(Q(act_state__in=ENDED)|~Q(pk__in=assigned_ticket_ids(tenant,user)))
                        .values_list('workflow_version_id',flat=True).distinct()) if data.get('preview') else set()
        definitions = Component.objects.filter(tenant_id=tenant,version_id__in=active,type__in=SUPPORTED).order_by('order_id','id')
        for f in definitions:
            if f.component_key=='title' or f.component_key in excluded[f.version_id]:
                continue
            v = versions[f.version_id]
            key = str(v.workflow_id)+':'+f.type+':'+f.component_key
            if key not in selected and not data.get('preview'):
                continue
            if data.get('preview') and f.version_id not in full_view and key not in fields and not safe_field_tickets(tenant,user,f).filter(
                    id__in=scope.values('id')).exists():
                continue
            title = v.name+' / '+f.component_name
            group = fields.setdefault(key,dict(id=key,name=title,type=f.type,definitions=[]))
            group['definitions'].append(f)
        duplicates = {}
        for group in fields.values():
            duplicates[group['name']] = duplicates.get(group['name'],0)+1
        for group in fields.values():
            if duplicates[group['name']]>1:
                f=group['definitions'][0]
                group['name'] += ' ('+f.component_key+' · '+str(f.workflow_id)[:8]+')'
    if data.get('preview'):
        return api_response(0,'',dict(count=scope.count(),fields=[
            dict(id=g['id'],name=g['name'],type=g['type']) for g in fields.values()]))
    basic = data.get('basic',[])
    if not isinstance(basic,list) or len(basic)>len(BASIC) or not (selected or basic) or not set(basic)<=BASIC.keys() or not set(selected)<=fields.keys():
        raise ValueError('请重新选择可导出的字段')
    rows = list(scope.order_by('-created_at','id')[:10001])
    if not rows or len(rows)>10000:
        raise ValueError('没有匹配工单' if not rows else '超过 10000 单，请按日期或工作流分批导出')
    ids = {row.id for row in rows}
    values = {}
    names = dict(User.objects.filter(tenant_id=tenant,id__in={r.creator_id for r in rows}).values_list('id','name'))
    for key in selected:
        for f in fields[key]['definitions']:
            visible = safe_field_tickets(tenant,user,f).order_by().values('id')
            column = {'textarea':'rich_text_value','number':'number_value','date':'date_value',
                      'datetime':'datetime_value','time':'time_value'}.get(f.type,'common_value')
            options = {str(o['key']):str(o.get('label',o['key'])) for o in (f.props or {}).get('options_with_keys') or (f.props or {}).get('options') or [] if isinstance(o,dict) and 'key' in o}
            records = CustomField.objects.filter(tenant_id=tenant,ticket_id__in=visible,field_key=f.component_key,
                field_type__in=SUPPORTED|{'richtext'}).filter(ticket_id__in=ids).values_list('ticket_id',column)
            if f.type in ('user','department'):
                tokens = {s for _,raw in records for s in (raw or '').split(',')}
                model = User if f.type=='user' else Dept
                options = {str(pk):name for pk,name in model.objects.filter(tenant_id=tenant,id__in=tokens-{''}).values_list('id','name')}
            for ticket_id,val in records:
                if options and val and f.type in ('select','checkbox','radio','user','department'):
                    val = '、'.join(options.get(s,s) for s in val.split(','))
                values[ticket_id,key] = val
    response = HttpResponse(content_type='text/csv; charset=utf-8')
    response['Content-Disposition'] = 'attachment; filename="tickets.csv"'
    response['Cache-Control'] = 'no-store'
    response.write('\ufeff')
    writer = csv.writer(response)
    writer.writerow([BASIC[k] for k in basic]+[cell(fields[k]['name']) for k in selected])
    for row in rows:
        v = versions.get(row.workflow_version_id)
        base = dict(category=v.ticket_category.name if v and v.ticket_category_id else '',id=row.id,sn=row.sn,title=row.title,workflow=v.name if v else '',version=v.version.name if v else '',
                    state=STATES.get(row.act_state,row.act_state),creator=names.get(row.creator_id,''),
                    created=row.created_at,updated=row.updated_at)
        writer.writerow([cell(base[k]) for k in basic]+[cell(values.get((row.id,k))) for k in selected])
    return response


class TicketExportView(BaseView):
    def handle(self, request):
        try:
            return report(request,json.loads(request.body) if request.method=='POST' else None)
        except (CustomCommonException,ValueError,ValidationError,OverflowError) as exc:
            return api_response(-1,str(exc),{})
        except (TypeError,AttributeError,KeyError):
            return api_response(-1,'导出参数不正确',{})

    get = post = handle
