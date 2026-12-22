"""Permission-scoped detail analysis. No writes or approval-time aggregation."""
from collections import defaultdict
from datetime import datetime, time, timedelta
import math
from uuid import UUID
from zoneinfo import ZoneInfo
from django.db.models import Q, Max
from django.utils import timezone
from django.utils.dateparse import parse_date
from apps.account.models import User, UserDept, Dept, Role
from apps.workflow.models import BasicInfo, Component, Node as WorkflowNode
from apps.ticket.models import Record, FlowHistory, CustomField
from apps.ticket.sla_models import TicketSLA, TicketSLAMetric, TicketHold
from apps.ticket.timing_models import TicketNodeVisit, TicketVisitMetric, TicketAssignmentSpan
from service.permission.menu_permission import has_permission
from service.exception.custom_common_exception import CustomCommonException

ZONE = ZoneInfo('Asia/Shanghai')
LIMIT = 5000
DIMENSIONS = ['service', 'stage', 'node', 'department', 'group', 'version', 'priority', 'day']


def require(tenant, user, permission='sla_analysis'):
    if not has_permission(tenant, user, permission):
        raise CustomCommonException('没有服务分析权限' if permission == 'sla_analysis' else '没有持续改进权限')


def visible_tickets(tenant, user, app):
    from service.ticket.ticket_base_service import ticket_base_service_ins as tickets
    category = 'all' if has_permission(tenant, user, 'ticket_all') else 'view' if has_permission(tenant, user, 'ticket_view') else 'relation'
    return tickets.get_ticket_list(tenant_id=tenant, user_id=user, app_name=app, category=category, return_queryset=True)


def identifier(value):
    try:
        return str(UUID(str(value)))
    except (ValueError, TypeError, AttributeError):
        raise CustomCommonException('分析对象标识无效')


def normalize(raw):
    if not isinstance(raw, dict):
        raise CustomCommonException('报表配置格式无效')
    today = timezone.now().astimezone(ZONE).date()
    start, end = parse_date(str(raw.get('start') or today-timedelta(days=29))), parse_date(str(raw.get('end') or today))
    if not start or not end or end < start or (end-start).days > 365:
        raise CustomCommonException('请选择有效日期，单次分析最长366天')
    config = {key: raw.get(key, '') for key in ['service', 'workflow', 'version', 'stage', 'node', 'department', 'priority_field', 'priority_value', 'group']}
    for key in ['workflow', 'version', 'node', 'department', 'priority_field', 'group']:
        if config[key] and not (key in ('department','group') and config[key]=='unassigned'):
            config[key] = identifier(config[key])
    config['priority_unset']=raw.get('priority_unset') is True
    config.update(start=start.isoformat(), end=end.isoformat(), basis=raw.get('basis', 'closed'), mode=raw.get('mode', 'finished'),
        dimension=raw.get('dimension', 'service'), status=raw.get('status', 'all'), measure=raw.get('measure','overall'), metric=raw.get('metric', 'rate'), chart=raw.get('chart', 'bar'),
        custom_filters=raw.get('custom_filters') or [], comparison=raw.get('comparison', 'none'), compare_start=raw.get('compare_start', ''), compare_end=raw.get('compare_end', ''))
    choices = {'measure':['overall','response'], 'basis':['submitted','closed','entered','calculated'], 'mode':['finished','ongoing'], 'dimension':DIMENSIONS,
        'status':['all','overdue','risk','held'], 'metric':['rate','overdue','mean','median','p90','backlog','rework_rate','count'],
        'chart':['bar','trend','stacked','distribution','ranking','table'], 'comparison':['none','previous','custom']}
    for key, allowed in choices.items():
        if config[key] not in allowed:
            raise CustomCommonException('不支持的分析选项：'+key)
    if config['mode'] == 'ongoing' and config['basis'] == 'closed':
        raise CustomCommonException('在途工单不能按办结时间筛选')
    if config['measure']=='response' and (config['stage'] or config['node'] or config['dimension'] in ('stage','node','department','group')):
        raise CustomCommonException('首次响应分析仅支持服务、工作流版本、优先级或日期维度；阶段下钻请切换整体办结')
    if config['dimension'] == 'priority' and not config['priority_field']:
        raise CustomCommonException('请先指定代表优先级的表单字段')
    if not isinstance(config['custom_filters'], list) or len(config['custom_filters']) > 10:
        raise CustomCommonException('最多10项表单筛选条件')
    if config['custom_filters'] and not config['workflow']:
        raise CustomCommonException('表单筛选需要先选择工作流')
    return config


def metadata(tenant, user, app):
    require(tenant, user)
    scope = visible_tickets(tenant, user, app)
    versions = list(BasicInfo.objects.filter(tenant_id=tenant, version_id__in=scope.values('workflow_version_id')).values('workflow_id','version_id','name','version__name').order_by('name','version__name'))
    if len(versions) > 2000:
        raise CustomCommonException('工作流版本过多，请联系管理员缩小应用授权范围')
    service_rows = TicketSLA.objects.filter(tenant_id=tenant, ticket_id__in=scope.values('id'), binding='bound').values_list('snapshot__code','snapshot__name').distinct()
    services = {}
    for code,name in service_rows.iterator():
        services[code or '']=name or '未命名服务'
    versions=[{'workflow_id':r['workflow_id'],'version_id':r['version_id'],'workflow_name':r['name'],'version_name':r['version__name']} for r in versions]
    category='all' if has_permission(tenant,user,'ticket_all') else 'view' if has_permission(tenant,user,'ticket_view') else 'relation'
    return {'categories':list(TicketNodeVisit.objects.filter(tenant_id=tenant,ticket_id__in=scope.values('id')).values('category','category_name').distinct()), 'roles':list(Role.objects.filter(tenant_id=tenant,kind='ticket').values('id','name')), 'can_manage_reports':has_permission(tenant,user,'setting_sla') or has_permission(tenant,user,'sla_improvement'), 'category':category,'can_improve':has_permission(tenant,user,'sla_improvement'), 'teams':list(Dept.objects.filter(tenant_id=tenant).filter(Q(id__in=UserDept.objects.filter(tenant_id=tenant,user_id=user).values('dept_id'))|Q(leader_id=user)).values('id','name')), 'versions':versions, 'services':[{'code':k,'name':v} for k,v in sorted(services.items())],
        'departments':list(Dept.objects.filter(tenant_id=tenant, id__in=UserDept.objects.filter(tenant_id=tenant).values('dept_id')).values('id','name')),
        'dimensions':DIMENSIONS, 'max_samples':LIMIT}


def quantile(values, probability):
    if not values:
        return None
    ordered = sorted(values)
    position = (len(ordered)-1)*probability
    lower = int(math.floor(position)); upper = int(math.ceil(position))
    return ordered[lower]+(ordered[upper]-ordered[lower])*(position-lower)


def summarize(rows):
    tickets = {row['ticket_id'] for row in rows}
    values = [row['duration'] for row in rows if row['duration'] is not None]
    met = {row['ticket_id'] for row in rows if row['state'] == 'met' and not row['incomplete']}
    overdue = {row['ticket_id'] for row in rows if row['state'] == 'overdue'}
    evaluated = met | {row['ticket_id'] for row in rows if row['state']=='overdue' and not row['incomplete']}
    # If repeated visits share a ticket, a single stage breach takes precedence.
    met -= overdue
    return {'count':len(tickets), 'samples':len(rows), 'timed_samples':len(values), 'met':len(met), 'overdue':len(overdue),
        'evaluated':len(evaluated), 'rate':round(len(met)/len(evaluated)*100, 2) if evaluated and all(row['closed'] for row in rows) else None,
        'overdue_rate':round(len(overdue)/len(tickets)*100,2) if tickets and any(not row['closed'] for row in rows) else None,
        'mean':sum(values)/len(values) if values else None, 'median':quantile(values,.5), 'p90':quantile(values,.9),
        'backlog':len({row['ticket_id'] for row in rows if not row['closed']}),
        'rework_rate':round(len({row['ticket_id'] for row in rows if row['rework']})/len(tickets)*100,2) if tickets else None,
        'incomplete':len({row['ticket_id'] for row in rows if row['incomplete']}),
        'risk':len({row['ticket_id'] for row in rows if row['state']=='risk'})}


def dataset(tenant, user, app, config, live=False):
    visible = visible_tickets(tenant, user, app)
    if config['workflow']: visible = visible.filter(workflow_id=config['workflow'])
    if config['version']: visible = visible.filter(workflow_version_id=config['version'])
    if config['custom_filters']:
        from service.ticket.ticket_search import build_filters
        visible = visible.filter(build_filters(tenant,user,config['workflow'],config['custom_filters']))
    priority = None
    if config['priority_field']:
        from service.ticket.ticket_search import safe_field_tickets, controlled_keys
        priority = Component.objects.filter(tenant_id=tenant, id=config['priority_field'], type__in=['select','radio','text']).first()
        if not priority or priority.component_key in controlled_keys(tenant,priority.version_id):
            raise CustomCommonException('优先级字段不支持分析')
        if config['workflow'] and str(priority.workflow_id) != config['workflow']:
            raise CustomCommonException('优先级字段与工作流不一致')
        visible = visible.filter(id__in=safe_field_tickets(tenant,user,priority).values('id'), workflow_version_id=priority.version_id)
        if config['priority_unset']:
            present=CustomField.objects.filter(tenant_id=tenant,field_key=priority.component_key).exclude(common_value__isnull=True).exclude(common_value='').values('ticket_id')
            visible=visible.exclude(id__in=present)
        elif config['priority_value']:
            visible = visible.filter(id__in=CustomField.objects.filter(tenant_id=tenant,field_key=priority.component_key, common_value=str(config['priority_value'])).values('ticket_id'))
    lower = datetime.combine(parse_date(config['start']),time(),ZONE)
    upper = datetime.combine(parse_date(config['end'])+timedelta(days=1),time(),ZONE)
    slas = TicketSLA.objects.filter(tenant_id=tenant,ticket_id__in=visible.values('id'))
    slas = slas.filter(outcome='finished',closed_at__isnull=False) if config['mode']=='finished' else slas.filter(closed_at__isnull=True,accepted_at__isnull=False)
    if config['service']: slas = slas.filter(snapshot__code=config['service'])
    date_column = {'submitted':'accepted_at','closed':'closed_at','calculated':'calculated_at'}.get(config['basis'])
    if date_column and not live: slas = slas.filter(**{date_column+'__gte':lower,date_column+'__lt':upper})
    visits = TicketNodeVisit.objects.filter(tenant_id=tenant,ticket_id__in=slas.values('ticket_id'))
    if config['stage']: visits = visits.filter(category=config['stage'])
    if config['node']: visits = visits.filter(node_id=config['node'])
    if config['basis']=='entered' and not live: visits=visits.filter(entered_at__gte=lower,entered_at__lt=upper)
    if config['group']:
        nodes=WorkflowNode.objects.filter(tenant_id=tenant,props__assignee_type='roles')
        if config['group']=='unassigned':
            visits=visits.exclude(node_id__in=nodes.exclude(props__assignee='').values('id'))
        else:
            nodes=nodes.filter(props__assignee__regex=r'(^|,)\s*'+config['group']+r'\s*(,|$)')
            visits=visits.filter(node_id__in=nodes.values('id'))
    if config['department'] and config['department']!='unassigned':
        members = UserDept.objects.filter(tenant_id=tenant,dept_id=config['department']).values('user_id')
        visits=visits.filter(id__in=TicketAssignmentSpan.objects.filter(tenant_id=tenant,user_id__in=members).values('visit_id'))
    if config['department']=='unassigned':
        members=UserDept.objects.filter(tenant_id=tenant).values('user_id')
        visits=visits.exclude(id__in=TicketAssignmentSpan.objects.filter(tenant_id=tenant,user_id__in=members).values('visit_id'))
    if config['stage'] and not config['node'] and not config['department'] and not config['group'] and config['basis']!='entered':
        slas=slas.filter(ticket_id__in=TicketSLAMetric.objects.filter(tenant_id=tenant,scope='stage',category=config['stage']).values('sla_id'))
    if any(config[key] for key in ['node','department','group']) or config['basis']=='entered':
        slas = slas.filter(ticket_id__in=visits.values('ticket_id'))
    sla_rows=list(slas[:LIMIT+1])
    if len(sla_rows)>LIMIT:
        raise CustomCommonException('样本超过5000单，请缩小时间或筛选范围；不会截断后计算分位数')
    ids=[s.ticket_id for s in sla_rows]
    tickets={row.id:row for row in visible.filter(id__in=ids)}
    visits=list(visits.filter(ticket_id__in=ids).select_related('ticketvisitmetric')[:20001])
    if len(visits)>20000: raise CustomCommonException('节点区间超过20000条，请缩小范围')
    configured_groups={}
    for identity,props in WorkflowNode.objects.filter(tenant_id=tenant,id__in=[v.node_id for v in visits]).values_list('id','props'):
        if (props or {}).get('assignee_type')=='roles':
            try: configured_groups[identity]=[identifier(v.strip()) for v in props.get('assignee','').split(',') if v.strip()]
            except CustomCommonException: configured_groups[identity]=[]
    visit_ids=[v.id for v in visits]
    spans=list(TicketAssignmentSpan.objects.filter(tenant_id=tenant,visit_id__in=visit_ids).values('visit_id','user_id','assigned_at','ended_at'))
    memberships=defaultdict(set)
    for member,dept in UserDept.objects.filter(tenant_id=tenant,user_id__in=[s['user_id'] for s in spans]).values_list('user_id','dept_id'):
        memberships[member].add(str(dept))
    depts=dict((str(d),n) for d,n in Dept.objects.filter(tenant_id=tenant).values_list('id','name'))
    role_names={str(r):n for r,n in Role.objects.filter(tenant_id=tenant,kind='ticket').values_list('id','name')}
    departments=defaultdict(set)
    for span in spans: departments[span['visit_id']].update(memberships[span['user_id']])
    all_metrics=list(TicketSLAMetric.objects.filter(tenant_id=tenant,sla_id__in=ids))
    metrics={(m.sla_id,m.key):m for m in all_metrics}
    stage_metrics=defaultdict(list)
    for metric in all_metrics:
        if metric.scope=='stage': stage_metrics[metric.sla_id].append(metric)
    by_ticket=defaultdict(list)
    for visit in visits: by_ticket[visit.ticket_id].append(visit)
    priorities={}
    if priority:
        priorities=dict(CustomField.objects.filter(tenant_id=tenant,ticket_id__in=ids,field_key=priority.component_key).values_list('ticket_id','common_value'))
    options={str(o.get('key')):str(o.get('label',o.get('key'))) for o in (priority.props or {}).get('options',[])} if priority else {}
    rows=[]
    for sla in sla_rows:
        ticket=tickets[sla.ticket_id]
        candidates=by_ticket[sla.ticket_id]
        repeated=any(v.ordinal>1 for v in candidates)
        dimension=config['dimension']
        selected=[]
        if dimension in ('node','department','group') or config['node']:
            for visit in candidates:
                if visit.node_type in ('start','end'): continue
                vm=getattr(visit,'ticketvisitmetric',None)
                metric=metrics.get((sla.ticket_id,'stage:'+visit.category))
                valid=vm is not None and not visit.dirty and visit.quality=='recorded'
                dept_list=sorted(departments[visit.id]) or ['unassigned']
                keys=dept_list if dimension=='department' else (configured_groups.get(visit.node_id) or ['unassigned']) if dimension=='group' else [str(visit.node_id)]
                for key in keys:
                    if config['department'] and dimension=='department' and key!=config['department']: continue
                    if config['group'] and dimension=='group' and key!=config['group']: continue
                    selected.append((key,depts.get(key,'未分配部门') if dimension=='department' else role_names.get(key,'未分配处理组' if key=='unassigned' else '已停用处理组') if dimension=='group' else visit.node_name,
                        vm.service_seconds if valid else None,metric,visit.entered_at,not valid,vm.calculated_at if vm else None,vm.policy if vm else visit.policy))
        else:
            selected_metrics=stage_metrics[sla.ticket_id] if dimension=='stage' else [metrics.get((sla.ticket_id,'response' if config['measure']=='response' else 'stage:'+config['stage'] if config['stage'] else 'overall'))]
            for metric in selected_metrics:
                if not metric: continue
                if config['basis']=='entered' and metric.scope=='stage' and metric.category not in {v.category for v in candidates}: continue
                if metric.scope=='stage' and metric.category not in {v.category for v in candidates} and metric.consumed_seconds==0: continue
                if config['stage'] and metric.category!=config['stage'] and dimension=='stage': continue
                key,label={'service':(sla.snapshot.get('code','unconfigured'),sla.snapshot.get('name','未配标准')),
                    'version':(str(ticket.workflow_version_id),str(ticket.workflow_version_id)),
                    'priority':(str(priorities.get(ticket.id) or 'unset'),options.get(str(priorities.get(ticket.id)),str(priorities.get(ticket.id) or '未设置'))),
                    'stage':(metric.category,metric.name), 'day':(getattr(sla,date_column or 'accepted_at'), '')}.get(dimension,('',''))
                point=getattr(sla,date_column or 'accepted_at')
                if config['basis']=='entered': point=min((v.entered_at for v in candidates),default=sla.accepted_at)
                if dimension=='day': key=point.astimezone(ZONE).date().isoformat() if point else 'unknown';label=key
                valid=metric.state not in ('abnormal','data_incomplete','calendar_unavailable','unanswered') and sla.binding=='bound' and not sla.error
                if metric.scope=='stage' and metric.category not in {v.category for v in candidates}: valid=False
                selected.append((str(key),label,metric.consumed_seconds if valid else None,metric,point,not valid,metric.calculated_at,sla.snapshot.get('policy',{})))
        if not selected and dimension not in ('stage','node','department','group'):
            selected=[(sla.snapshot.get('code','unconfigured'),sla.snapshot.get('name','未配标准'),None,None,sla.accepted_at,True,None,sla.snapshot.get('policy',{}))]
        for key,label,duration,metric,point,incomplete,calculated_at,policy in selected:
            state=metric.state if metric else 'unconfigured'
            if config['status']!='all' and state!=config['status']: continue
            rows.append({'key':key,'label':label,'ticket_id':str(ticket.id),'duration':duration,'state':state,
                'closed':bool(sla.closed_at),'incomplete':incomplete,'rework':repeated,'point':point,
                'calculated_at':calculated_at,
                'service_code':sla.snapshot.get('code',''), 'service_revision':sla.snapshot.get('revision'),
                'target':metric.target_seconds if metric else None,'metric_scope':metric.scope if metric else '',
                'policy':policy, 'node_sample':dimension in ('node','department','group') or bool(config['node'])})
    version_names={str(v):n+' · '+(vn or '未命名版本') for v,n,vn in BasicInfo.objects.filter(tenant_id=tenant,version_id__in=[t.workflow_version_id for t in tickets.values()]).values_list('version_id','name','version__name')}
    if config['dimension']=='version':
        for row in rows: row['label']=version_names.get(row['key'],row['key'])
    return rows, {'tickets':tickets,'visits':visits,'spans':spans,'visible':visible,'sla_rows':sla_rows,'all_metrics':all_metrics}


def explain_empty(tenant,user,config,context):
    # These diagnostic totals deliberately ignore dates: legacy tickets may not
    # have a trustworthy submission/closure timestamp in the SLA ledger.
    visible=context['visible']
    records=visible.filter(act_state='finished') if config['mode']=='finished' else visible.exclude(act_state__in=['finished','closed','force_closed','in_draft'])
    slas=TicketSLA.objects.filter(tenant_id=tenant,ticket_id__in=records.values('id'))
    counts={'visible_tickets':visible.count(),'mode_tickets':records.count(),'with_sla':slas.count(),
        'without_sla':records.exclude(id__in=slas.values('ticket_id')).count(),'bound_sla':slas.filter(binding='bound').count(),
        'matched_sla':len(context['sla_rows'])}
    if not counts['visible_tickets']:
        code='no_visible_tickets';message='所选工作流、版本或表单条件下，没有当前权限可查看的工单。'
        steps=['请检查工作流和表单筛选，或确认工单查看权限。']
    elif not counts['mode_tickets']:
        code='no_closed_tickets' if config['mode']=='finished' else 'no_ongoing_tickets'
        message='该范围有工单，但没有正常办结工单。' if config['mode']=='finished' else '该范围有工单，但没有在途工单。'
        steps=['请选择合适的分析对象；草稿、强制关闭不按正常办结统计。']
    elif not counts['with_sla']:
        code='not_collected';message='该范围有工单，但尚未采集到对应SLA记录，不能计算达标率或耗时分位数。'
        steps=['请先检查服务标准和SLA后台采集。','新提交工单按当时已生效的标准匹配；历史工单不会自动补造SLA承诺或精确时间。']
    elif not counts['bound_sla']:
        code='no_bound_standard';message='已有SLA记录，但没有匹配到有效服务标准，暂不能评估达标。'
        steps=['请管理员检查服务标准是否已生效、匹配条件和配置冲突。','调整标准不会直接改写历史工单的承诺快照。']
    elif not context['sla_rows']:
        code='filters_no_match';message='已有SLA采集记录，但当前时间、服务或下钻条件没有匹配样本；也可能办结结果尚未完成后台计算。'
        steps=['核对提交/办结时间口径，适当放宽日期或清除附加条件。','若刚完成工单，请等待后台计算后再分析。']
    else:
        code='missing_metric';message='已匹配到SLA工单，但所选指标或节点时序没有可用样本。'
        steps=['检查是否配置该阶段或首次响应目标，以及节点计时是否已汇总。']
    from service.ticket.sla_catalog import services
    flow_ids=set(visible.order_by().values_list('workflow_id',flat=True))
    configured={row.workflow_id for row in services(tenant,at=timezone.now()) if row.enabled and row.workflow_id in flow_ids}
    return {'code':code,'message':message,'steps':steps,'counts':counts,
        'configured_workflows':len(configured),'scope_workflows':len(flow_ids),
        'can_configure':has_permission(tenant,user,'setting_sla'),
        'scope_note':'诊断数量按当前可见工作流、版本、表单条件及分析对象统计，不限制日期，也不等于图表样本数量。'}


def run(tenant,user,app,raw,compare=True,live=False):
    require(tenant,user)
    config=normalize(raw)
    rows,context=dataset(tenant,user,app,config,live=live)
    grouped=defaultdict(list)
    for row in rows: grouped[row['key']].append(row)
    if len(grouped)>200: raise CustomCommonException('分组超过200项，请缩小范围')
    groups=[{'key':key,'label':part[0]['label'],**summarize(part)} for key,part in sorted(grouped.items())]
    summary=summarize(rows)
    summary['eligible_tickets']=len(context['sla_rows'])
    summary['unrepresented']=len(context['sla_rows'])-summary['count']
    diagnostics=explain_empty(tenant,user,config,context) if not summary['count'] else None
    policies={(r['service_code'],r['service_revision'],str(r['policy'].get('code')),r['policy'].get('revision'),r['target']) for r in rows}
    calculated=[r['calculated_at'] for r in rows if r['calculated_at']]
    result={'diagnostics':diagnostics,'config':config,'summary':summary,'groups':groups,'oldest_calculation':min(calculated) if calculated else None,
        'newest_calculation':max(calculated) if calculated else None, 'sample_limit':LIMIT,
        'commitments':[list(p) for p in sorted(policies,key=str)],
        'warnings':['只分析当前查看权限内的工单；正常办结与在途工单分开。','耗时按对应版本的服务日历扣除非服务时段与挂起；页面单位为服务小时。时间口径选择样本队列，耗时仍为该指标累计值，不做时间窗切片。','P90与中位数按原始明细样本插值计算，不使用日报均值。',
        '部门按当前组织关系及实际分派区间归属，多部门协作可重复归属；不做个人效率排名。',
        '统计截至时间筛选最近计算快照，不等于历史时点回放。',
        '返工率按节点重复进入识别，不能单凭时间或重复进入推断人员责任。','未进入的阶段不计为阶段达标；缺少节点证据时不把阶段耗时当作完整样本。']}
    if any(r['node_sample'] for r in rows): result['warnings'].append('节点/部门耗时以节点区间为样本；超时状态引用关联业务阶段SLA，并非节点独立SLA。节点统计日历可能不同于服务承诺日历。')
    if summary['unrepresented']: result['warnings'].append(f"有{summary['unrepresented']}单缺少所选维度的指标或节点时序，未进入图表；不能视为达标。")
    if config['measure']=='response': result['warnings'].append('首次响应以服务承诺中已配置的首次有效人工处理指标为准，未配置响应目标的样本不补造响应耗时。')
    result['warnings'].append('处理组按工单所属流程版本中的角色配置归属，不追溯推断人员当时的角色成员关系。')
    if summary['incomplete']: result['warnings'].append('存在数据不完整或未配置承诺的样本，耗时分位数排除不可用样本，不能据此确认整体达标。')
    buckets=[0]*5
    for row in rows:
        if row['duration'] is not None:
            hours=row['duration']/3600
            buckets[0 if hours<=2 else 1 if hours<=4 else 2 if hours<=8 else 3 if hours<=16 else 4]+=1
    age_by_ticket={}
    for row in rows:
        if not row['closed'] and row['point'] and row['calculated_at']:
            age=max(0,(row['calculated_at']-row['point']).total_seconds())
            age_by_ticket[row['ticket_id']]=max(age,age_by_ticket.get(row['ticket_id'],0))
    age_bins=[0]*5
    for age in age_by_ticket.values():
        h=age/3600;age_bins[0 if h<=2 else 1 if h<=8 else 2 if h<=24 else 3 if h<=72 else 4]+=1
    result['aging']=[{'label':name,'count':n} for name,n in zip(['≤2小时','2～8小时','8～24小时','1～3天','>3天'],age_bins)]
    result['distribution']=[{'label':label,'count':n} for label,n in zip(['≤2小时','2～4小时','4～8小时','8～16小时','>16小时'],buckets)]
    if compare and config['comparison']!='none':
        previous={**config,'comparison':'none'}
        if config['comparison']=='previous':
            length=(parse_date(config['end'])-parse_date(config['start'])).days+1
            end=parse_date(config['start'])-timedelta(days=1)
            previous.update(start=(end-timedelta(days=length-1)).isoformat(),end=end.isoformat())
        else: previous.update(start=config['compare_start'],end=config['compare_end'])
        if not previous['start'] or not previous['end']: raise CustomCommonException('请填写对比起止日期')
        prior=run(tenant,user,app,previous,False)
        result['comparison']={'config':prior['config'],'summary':prior['summary'], 'groups':prior['groups'], 'distribution':prior['distribution'], 'commitments_changed':prior['commitments']!=result['commitments']}
    stage_counts=defaultdict(set)
    selected_ids={r['ticket_id'] for r in rows}
    for metric in context['all_metrics']:
        if config['measure']=='response': continue
        if config['stage'] and metric.category!=config['stage']: continue
        if config['node'] and metric.category not in {v.category for v in context['visits']}: continue
        if str(metric.sla_id) in selected_ids and metric.scope=='stage' and metric.state=='overdue': stage_counts[(metric.category,metric.name)].add(str(metric.sla_id))
    leaders=sorted(stage_counts.items(),key=lambda item:-len(item[1]))
    result['observations']=[]
    if leaders:
        (category,name),sample=leaders[0]
        result['observations'].append({'text':f'当前样本中，{name}阶段超时工单最多，共{len(sample)}单。建议检查该阶段的分派、通知和交接记录；仅凭耗时不能确定责任或原因。',
            'sample':len(sample),'evidence_config':{**config,'stage':category,'dimension':'node','status':'overdue'},'uncertainty':'尚未校正工单复杂程度、多人协作及通知到达情况。'})
        if category=='verification':
            waiting=[v for v in context['visits'] if str(v.ticket_id) in sample and v.category=='verification' and not v.left_at]
            accepted=set(FlowHistory.objects.filter(tenant_id=tenant,ticket_id__in=sample,node_id__in=[v.node_id for v in waiting],processor_type='user',action_type='accept').values_list('ticket_id','node_id'))
            missing={str(v.ticket_id) for v in waiting if (v.ticket_id,v.node_id) not in accepted}
            if missing:
                result['observations'].append({'text':f'验证超时样本中，{len(missing)}单在当前验证节点尚未记录人工同意操作。建议检查通知、分派和验收安排；这不能证明没有进行线下验证。','sample':len(missing),'evidence_config':{**config,'stage':'verification','dimension':'stage','status':'overdue'},'uncertainty':'留言、线下沟通及通知到达情况未纳入有效验证操作判断。'})
    elif not rows: result['observations'].append({'text':'当前范围没有可分析样本，请调整日期或筛选条件。','sample':0})
    else: result['observations'].append({'text':'当前为首次响应分析，请结合响应样本及通知、分派记录继续核对。' if config['measure']=='response' else '当前样本未发现已计算的阶段超时；请结合数据完整性和在途风险继续检查。','sample':summary['count']})
    comparison=result.get('comparison')
    if comparison and summary['rate'] is not None and comparison['summary']['rate'] is not None and summary['rate']<comparison['summary']['rate']:
        result['observations'].append({'text':f"达标率由对比期的{comparison['summary']['rate']}%降至{summary['rate']}%。当前样本{summary['count']}单，对比期{comparison['summary']['count']}单；请结合阶段超时贡献与服务承诺变化判断，不能直接归责个人。",'sample':summary['count'],'uncertainty':'样本量、复杂程度和服务构成可能不同，相关关系不等于因果关系。'})
    return result


def details(tenant,user,app,raw,page=1):
    require(tenant,user)
    config=normalize(raw)
    rows,context=dataset(tenant,user,app,config)
    ids=sorted({r['ticket_id'] for r in rows})
    page=max(1,int(page)); selected=ids[(page-1)*20:page*20]
    visits=[v for v in context['visits'] if str(v.ticket_id) in selected]
    active_visits=[v for v in visits if not v.left_at]
    active_ids={v.id for v in active_visits}
    spans=[s for s in context['spans'] if s['visit_id'] in active_ids and s['ended_at'] is None]
    users={str(u.id):{'id':str(u.id),'name':u.name} for u in User.objects.filter(tenant_id=tenant,id__in=[s['user_id'] for s in spans])}
    last={str(r['ticket_id']):r['at'] for r in FlowHistory.objects.filter(tenant_id=tenant,ticket_id__in=selected).values('ticket_id').annotate(at=Max('created_at'))}
    records={str(t.id):t for t in context['tickets'].values()}
    related={}
    for ticket in context['visible'].filter(Q(parent_ticket_id__in=selected) | Q(id__in=[records[i].parent_ticket_id for i in selected if records[i].parent_ticket_id])).values('id','sn','title','parent_ticket_id','act_state'):
        related[str(ticket['id'])]=ticket
    items=[]
    for identity in selected:
        ticket=records[identity]
        owned=[s for s in spans if s['visit_id'] in {v.id for v in active_visits if str(v.ticket_id)==identity}]
        allocation=min((s['assigned_at'] for s in owned),default=None)
        clocks=[r['calculated_at'] for r in rows if r['ticket_id']==identity and r['calculated_at']]
        cutoff=min(clocks) if clocks else None
        items.append({'id':identity,'sn':ticket.sn,'title':ticket.title,'state':ticket.act_state,
            'handlers':list({str(s['user_id']):users.get(str(s['user_id']),{'name':'已停用人员'}) for s in owned}.values()),
            'assigned_at':allocation,'last_action_at':last.get(identity),'waiting_seconds':max(0,(cutoff-allocation).total_seconds()) if allocation and cutoff else None,
            'waiting_as_of':cutoff, 'parent':related.get(str(ticket.parent_ticket_id)) if ticket.parent_ticket_id else None,
            'children':[r for r in related.values() if str(r['parent_ticket_id'])==identity]})
    return {'items':items,'total':len(ids),'page':page,'config':config}


def timeline(tenant,user,app,ticket_id):
    require(tenant,user)
    ticket=visible_tickets(tenant,user,app).filter(id=identifier(ticket_id)).first()
    if not ticket: raise CustomCommonException('没有此工单的分析权限')
    visits=list(TicketNodeVisit.objects.filter(tenant_id=tenant,ticket_id=ticket.id).order_by('entered_at').values('id','node_name','category','category_name','entered_at','left_at','ordinal','exit_reason','quality','raw_seconds'))
    timing={str(row['visit_id']):row for row in TicketVisitMetric.objects.filter(tenant_id=tenant,visit_id__in=[v['id'] for v in visits]).values('visit_id','raw_seconds','service_seconds','held_seconds','effective_seconds','calculated_at')}
    for visit in visits: visit['timing']=timing.get(str(visit['id']))
    holds=list(TicketHold.objects.filter(tenant_id=tenant,ticket_id=ticket.id).order_by('started_at').values('visit_id','scope','reason','note','started_at','ended_at'))
    histories=list(FlowHistory.objects.filter(tenant_id=tenant,ticket=ticket).order_by('created_at').values('created_at','node__name','action_type','action__name','processor_type','processor','comment'))
    processor_ids=[]
    for history in histories:
        try: processor_ids.append(UUID(history['processor']))
        except (ValueError,TypeError,AttributeError): pass
    people={str(u.id):u.name for u in User.objects.filter(tenant_id=tenant,id__in=processor_ids)}
    for history in histories:
        history['processor']=people.get(history['processor'], '系统' if history['processor_type']!='user' else '已停用人员')
    return {'metrics':list(TicketSLAMetric.objects.filter(tenant_id=tenant,sla_id=ticket.id).values('name','scope','category','target_seconds','consumed_seconds','state','calculated_at')), 'ticket':{'id':ticket.id,'sn':ticket.sn,'title':ticket.title},'visits':visits,'holds':holds,'history':histories}
