import json
from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
from django.utils import timezone
from django.db.models import Q
from django.utils.dateparse import parse_date
from apps.account.models import User, Dept, UserDept
from apps.ticket.analytics_models import AnalysisReport, Improvement, ImprovementEvent
from service.ticket.analytics import require, normalize, run, identifier
from service.permission.menu_permission import has_permission
from service.exception.custom_common_exception import CustomCommonException


def freeze(value):
    return json.loads(json.dumps(value,cls=DjangoJSONEncoder,ensure_ascii=False))


def reports(tenant,user):
    require(tenant,user)
    teams=UserDept.objects.filter(tenant_id=tenant,user_id=user).values('dept_id')
    leaders=Dept.objects.filter(tenant_id=tenant,leader_id=user).values('id')
    query=Q(owner_id=user) | Q(visibility='team',team_id__in=teams) | Q(visibility='team',team_id__in=leaders)
    if has_permission(tenant,user,'setting_sla') or has_permission(tenant,user,'sla_improvement'):
        query |= Q(visibility='management')
    if User.objects.filter(tenant_id=tenant,id=user,type='admin').exists(): query=Q()
    return AnalysisReport.objects.filter(query,tenant_id=tenant).order_by('-updated_at')


def report_dict(row):
    return {key:getattr(row,key) for key in ['id','owner_id','name','visibility','team_id','config','revision','updated_at']}


def save_report(tenant,user,data):
    require(tenant,user)
    name=str(data.get('name','')).strip()
    if not 1<=len(name)<=100: raise CustomCommonException('报表名称为1～100字')
    visibility=data.get('visibility','personal')
    if visibility not in ['personal','team','management']: raise CustomCommonException('报表共享范围无效')
    team=identifier(data['team_id']) if data.get('team_id') else None
    if visibility=='team' and not (team and (UserDept.objects.filter(tenant_id=tenant,user_id=user,dept_id=team).exists() or Dept.objects.filter(tenant_id=tenant,id=team,leader_id=user).exists())):
        raise CustomCommonException('只能向本人所在或负责的部门共享报表')
    if visibility=='management' and not (has_permission(tenant,user,'setting_sla') or has_permission(tenant,user,'sla_improvement')):
        raise CustomCommonException('没有管理看板发布权限')
    config=normalize(data.get('config',{}))
    if not data.get('id'):
        return AnalysisReport.objects.create(tenant_id=tenant,owner_id=user,name=name,visibility=visibility,team_id=team if visibility=='team' else None,config=config)
    with transaction.atomic():
        row=AnalysisReport.objects.select_for_update().get(tenant_id=tenant,id=identifier(data['id']))
        if str(row.owner_id)!=str(user) and not User.objects.filter(tenant_id=tenant,id=user,type='admin').exists():
            raise CustomCommonException('只能修改自己的报表')
        if data.get('revision')!=row.revision: raise CustomCommonException('报表已更新，请重新加载')
        row.name=name;row.visibility=visibility;row.team_id=team if visibility=='team' else None;row.config=config;row.revision+=1;row.save()
        return row


def improvements(tenant,user):
    require(tenant,user);require(tenant,user,'sla_improvement')
    rows=Improvement.objects.filter(tenant_id=tenant)
    if not has_permission(tenant,user,'setting_sla'):
        rows=rows.filter(Q(creator_id=user)|Q(owner_id=user))
    return rows.order_by('-updated_at')


def improvement_dict(row):
    value={key:getattr(row,key) for key in ['id','name','problem','target','owner_id','creator_id','deadline','state','revision','config','baseline','check_result','report_id','updated_at']}
    value['events']=list(row.events.order_by('created_at').values('actor_id','operation','note','evidence','created_at'))
    people={str(u.id):u.name for u in User.objects.filter(tenant_id=row.tenant_id,id__in=[row.owner_id]+[e['actor_id'] for e in value['events']])}
    value['owner_name']=people.get(str(row.owner_id),'已停用人员')
    for event in value['events']: event['actor_name']=people.get(str(event['actor_id']),'已停用人员')
    return value


def capture_backlog(tenant,user,app,config):
    try:
        live=run(tenant,user,app,{**config,'mode':'ongoing','basis':'calculated','comparison':'none','status':'all','dimension':'service'},False,live=True)
        return {'as_of':timezone.now().isoformat(),'count':live['summary']['backlog'],'incomplete':live['summary']['incomplete'],'available':True}
    except CustomCommonException as exc:
        return {'as_of':timezone.now().isoformat(),'available':False,'reason':str(exc)}


def snapshot(result):
    return freeze({key:result.get(key) for key in ['config','summary','commitments','oldest_calculation','newest_calculation','warnings','observations']})


def create_improvement(tenant,user,app,data):
    require(tenant,user);require(tenant,user,'sla_improvement')
    name=str(data.get('name','')).strip();problem=str(data.get('problem','')).strip();target=str(data.get('target','')).strip()
    if not 1<=len(name)<=100 or not 1<=len(problem)<=10000 or not 1<=len(target)<=1000: raise CustomCommonException('请填写问题、改进目标和有效事项名称')
    deadline=parse_date(str(data.get('deadline','')))
    if not deadline: raise CustomCommonException('请填写有效截止日期')
    owner=identifier(data.get('owner_id') or user)
    if not User.objects.filter(tenant_id=tenant,id=owner,is_active=True).exists(): raise CustomCommonException('负责人必须为本租户有效用户')
    if not (has_permission(tenant,owner,'sla_analysis') and has_permission(tenant,owner,'sla_improvement')):
        raise CustomCommonException('负责人需要服务分析和持续改进权限，请先授权或更换负责人')
    config=normalize(data.get('config',{}))
    config['comparison']='none'
    if config['mode']!='finished': raise CustomCommonException('改进基线请使用正常办结工单，单独观察在途积压')
    report=None
    if data.get('report_id'):
        report=reports(tenant,user).filter(id=identifier(data['report_id'])).first()
        if not report: raise CustomCommonException('无权引用此报表')
    baseline=run(tenant,user,app,config)
    if not baseline['summary']['timed_samples']: raise CustomCommonException('当前范围没有基线样本，不能创建带基线的改进事项')
    baseline_value=snapshot(baseline)
    baseline_value['backlog_snapshot']=capture_backlog(tenant,user,app,config)
    with transaction.atomic():
        row=Improvement.objects.create(tenant_id=tenant,creator_id=user,owner_id=owner,name=name,problem=problem,target=target,
            deadline=deadline,report=report,config=config,baseline=baseline_value)
        ImprovementEvent.objects.create(tenant_id=tenant,improvement=row,actor_id=user,operation='plan',note=problem,evidence={'target':target,'baseline':row.baseline})
    return row


def update_improvement(tenant,user,app,data):
    row=improvements(tenant,user).get(id=identifier(data.get('id')))
    if str(user) not in (str(row.owner_id),str(row.creator_id)) and not has_permission(tenant,user,'setting_sla'):
        raise CustomCommonException('只有负责人或创建人可以推进事项')
    operation=data.get('operation');note=str(data.get('note','')).strip()
    if not 1<=len(note)<=10000: raise CustomCommonException('请填写措施、检查说明或固化结论（最多10000字）')
    evidence={}
    if operation=='do' and row.state not in ('plan','do','check'): raise CustomCommonException('此事项已结束')
    elif operation=='check':
        if row.state not in ('do','check'): raise CustomCommonException('请先记录执行措施')
        config={**row.config,'start':data.get('start'),'end':data.get('end'),'comparison':'none'}
        normalized=normalize(config)
        if parse_date(normalized['start'])<=parse_date(row.config['end']): raise CustomCommonException('检查周期必须晚于基线周期，不能重叠')
        checked=run(tenant,user,app,normalized)
        if not checked['summary']['timed_samples']: raise CustomCommonException('检查期无样本，不能确认改进效果')
        checked_value=snapshot(checked)
        checked_value['backlog_snapshot']=capture_backlog(tenant,user,app,config)
        evidence={'result':checked_value,'commitments_changed':row.baseline.get('commitments')!=checked['commitments'],
            'caution':'同时检查实际耗时与目标版本变化；达标率上升不等于交付耗时缩短。'}
    elif operation=='act':
        if row.state!='check' or not row.check_result: raise CustomCommonException('请先完成效果检查')
        evidence={'decision':data.get('decision'),'reference':str(data.get('reference',''))[:1000]}
        if evidence['decision'] not in ('adopt','continue','ineffective'): raise CustomCommonException('请选择固化、继续观察或无效重做')
        if evidence['decision']=='adopt' and not evidence['reference'].strip(): raise CustomCommonException('固化措施需填写流程/服务标准版本或制度引用')
    elif operation!='do': raise CustomCommonException('改进操作无效')
    with transaction.atomic():
        current=Improvement.objects.select_for_update().get(tenant_id=tenant,id=row.id)
        if data.get('revision')!=current.revision: raise CustomCommonException('事项已更新，请刷新后再操作')
        current.state=('do' if evidence.get('decision')=='continue' else 'plan' if evidence.get('decision')=='ineffective' else 'act') if operation=='act' else operation;current.revision+=1
        if operation=='check': current.check_result=freeze(evidence)
        current.save()
        ImprovementEvent.objects.create(tenant_id=tenant,improvement=current,actor_id=user,operation=operation,note=note,evidence=freeze(evidence))
    return current
