"""Explicit, idempotent synthetic demo seed. Never invokes ticket handling/tasks."""
from datetime import datetime, time, timedelta
from uuid import uuid5
from zoneinfo import ZoneInfo
from django.db import transaction
from django.utils import timezone
from apps.account.models import User, Dept, UserDept
from apps.workflow.models import Record as Workflow, Version, BasicInfo, Node, Edge, Component
from apps.ticket.models import Record, FlowHistory, User as TicketUser, CustomField, ChildTicketBatch, ChildTicketTask
from apps.ticket.timing_models import TicketNodeVisit, TicketAssignmentSpan, TicketTimingEvent
from apps.ticket.sla_models import SLAService, TicketSLA
from apps.ticket.analytics_models import AnalysisReport, Improvement
from service.ticket.service_time import add_service_seconds
from service.ticket.timing_rules import DEFAULTS
from service.ticket.timing_summary import calculate_visit
from service.ticket.sla import refresh_ticket
from service.ticket.sla_catalog import service_dict
from service.ticket.analysis_reports import freeze, save_report, create_improvement, update_improvement
from service.ticket.analytics import run

MARKER='sla_demo_v1'
ZONE=ZoneInfo('Asia/Shanghai')


@transaction.atomic
def seed(user_id=None):
    candidates=User.objects.filter(type='admin',is_active=True)
    if user_id: candidates=candidates.filter(id=user_id)
    owners=list(candidates[:2])
    if len(owners)!=1: raise ValueError('请指定唯一的管理员user_id来确定演示租户')
    owner=owners[0];tenant=owner.tenant_id;now=timezone.now();today=now.astimezone(ZONE).date()
    def uid(key): return uuid5(tenant,MARKER+':'+key)
    marker={'data_origin':'synthetic_demo','demo_set':MARKER}
    if Workflow.objects.filter(tenant_id=tenant,id=uid('workflow:vm')).exists():
        return {'already_seeded':True,'tenant_id':str(tenant),'tickets':Record.objects.filter(tenant_id=tenant,label__demo_set=MARKER).count(),
            'reports':list(AnalysisReport.objects.filter(tenant_id=tenant,name__startswith='演示·').values('name','id'))}
    def insert(model,**fields):
        obj=model(**fields);model.objects.bulk_create([obj]);return obj
    staff={};depts={}
    for key,name in [('approval','审批'),('implementation','实施'),('verification','验证')]:
        staff[key]=insert(User,id=uid('user:'+key),tenant_id=tenant,name='演示'+name+'员',alias='仅用于SLA演示',email='sla-demo-'+tenant.hex[:8]+'-'+key+'@example.invalid',password='!',type='normal',is_active=False,label=marker)
        depts[key]=insert(Dept,id=uid('dept:'+key),tenant_id=tenant,name='演示·'+name+'组',leader_id=owner.id,label=marker)
        insert(UserDept,tenant_id=tenant,user_id=staff[key].id,dept_id=depts[key].id)
    templates={}
    effective=datetime.combine(today-timedelta(days=60),time(9),ZONE)
    for key,name,multiplier,calendar in [('vm','虚机交付',1,'24x7'),('dns','DNS解析',.6,'8x5'),('lb','LB发布',.8,'24x7'),('resource','资源申请',1,'24x7')]:
        flow=insert(Workflow,id=uid('workflow:'+key),tenant_id=tenant,creator_id=owner.id,is_active=False,label=marker)
        version=insert(Version,id=uid('version:'+key),tenant_id=tenant,creator_id=owner.id,workflow=flow,name='演示v1',description='合成演示数据，不用于实际申请',type='default',label=marker)
        insert(BasicInfo,tenant_id=tenant,creator_id=owner.id,workflow=flow,version=version,name='演示·'+name,description='只读合成样例：流程已禁用，不创建真实申请、不发送通知。',label=marker)
        names=['开始','初审','复审','实施交付','验证验收','结束'];categories=['application','approval','approval','implementation','verification','end']
        nodes=[]
        for i,node_name in enumerate(names):
            props={'field_permissions':{'title':'required' if i==0 else 'readonly','vm_type':'optional' if i==0 else 'readonly','priority':'optional' if i==0 else 'readonly'},'timing_category':categories[i],'allow_hold':i in (1,2,3,4),'allow_whole_hold':i in (1,2,3,4),'assignee_type':'users','assignee':str(staff.get(categories[i],owner).id)}
            if i==0: props['timing_policy']=calendar
            if key=='resource' and i==3: props['assignee_type']='childticket'
            nodes.append(insert(Node,id=uid('node:'+key+':'+str(i)),tenant_id=tenant,creator_id=owner.id,workflow=flow,version=version,name=node_name,type='start' if i==0 else 'end' if i==5 else 'normal',props=props,layout={'x':i*260,'y':180},label=marker))
        edges=[]
        for i in range(5):
            edges.append(insert(Edge,tenant_id=tenant,creator_id=owner.id,workflow=flow,version=version,source_node=nodes[i],target_node=nodes[i+1],name='提交' if i==0 else '同意',type='accept',props={},layout={},label={}))
        row=insert(Component,tenant_id=tenant,creator_id=owner.id,workflow=flow,version=version,type='row',component_key='demo_row',component_name='演示表单',parent_component_id=None,props={},layout={},order_id=0)
        for i,(field,field_name,kind,options) in enumerate([('title','标题','text',[]),('vm_type','资源类型','select',[{'key':'standard','label':'标准型'},{'key':'high','label':'高性能型'}]),('priority','优先级','select',[{'key':'P1','label':'高优先级'},{'key':'P2','label':'普通优先级'}])]):
            insert(Component,tenant_id=tenant,creator_id=owner.id,workflow=flow,version=version,type=kind,component_key=field,component_name=field_name,parent_component=row,props={'options':options},layout={},order_id=i)
        policy={'code':calendar,'name':'5×8' if calendar=='8x5' else '7×24','revision':1,'data':DEFAULTS[-1 if calendar=='8x5' else -2][3]}
        limits=[16*multiplier,4*multiplier,6*multiplier,4*multiplier]
        if key=='dns': limits=[8,2,3,2]
        if key=='resource': limits=[72,4,64,4]
        targets=[{'scope':'overall','seconds':limits[0]*3600},{'scope':'response','seconds':2*multiplier*3600}]+[{'scope':'stage','category':c,'name':n,'seconds':h*3600} for c,n,h in zip(['approval','implementation','verification'],['审批','实施','验证'],limits[1:])]
        standard=insert(SLAService,id=uid('service:'+key),tenant_id=tenant,creator_id=owner.id,owner_id=owner.id,workflow_id=flow.id,code='DEMO_'+key.upper(),name='演示·'+name,description='合成SLA演示承诺，非真实服务目标。',effective_from=effective,policy=policy,targets=targets,pause_reasons=['演示：等待外部资源'],warning_percent=80)
        SLAService.objects.filter(pk=standard.pk).update(created_at=effective)
        standard.created_at=effective
        templates[key]=(flow,version,nodes,edges,policy,standard,multiplier)
    records={};serial=0
    def ticket(key,code,start,lengths,ongoing=False,hold=False):
        nonlocal serial
        serial+=1;flow,version,nodes,edges,policy,standard,_=templates[key]
        record=insert(Record,id=uid('ticket:'+code),tenant_id=tenant,creator_id=owner.id,workflow=flow,workflow_version=version,title='[演示] '+code+' · '+('验证等待' if ongoing and not hold else '挂起等待' if ongoing else '交付样例'),sn='DM-'+tenant.hex[:6]+'-'+today.strftime('%Y%m%d')+str(serial).zfill(4),act_state='on_going' if ongoing else 'finished',label=marker)
        for person in [owner]+list(staff.values()):
            insert(TicketUser,tenant_id=tenant,ticket=record,user=person,as_creator=person.id==owner.id,as_processor=True,as_assignee=False)
        for field,value in [('vm_type','high' if serial%3==0 else 'standard'),('priority','P1' if serial%4==0 else 'P2')]:
            insert(CustomField,tenant_id=tenant,ticket=record,field_key=field,field_type='select',common_value=value)
        histories=[];history_times=[];events=[];visits=[]
        def event(node,edge,at,action,actor):
            history=FlowHistory(id=uid('history:'+code+':'+str(len(histories))),tenant_id=tenant,creator_id=owner.id,ticket=record,node=node,action=edge,action_type=action,processor_type='user',processor=str(actor.id),comment='[演示] 合成流转记录，仅用于功能展示',ticket_data={'title':record.title,'vm_type':'standard','priority':'P2'},label=marker)
            histories.append(history);history_times.append(at)
            events.append(TicketTimingEvent(tenant_id=tenant,ticket_id=record.id,sn=record.sn,workflow_id=flow.id,version_id=version.id,source_id=node.id,target_id=edge.target_node_id,history_id=history.id,action=action,operator=str(actor.id),occurred_at=at,sla_processed_at=now))
        event(nodes[0],edges[0],start,'create',owner)
        fill=TicketNodeVisit(tenant_id=tenant,ticket_id=record.id,sn=record.sn,workflow_id=flow.id,version_id=version.id,node_id=nodes[0].id,node_name=nodes[0].name,node_type='start',workflow_name='演示·'+key,category='application',category_name='申请',entered_at=start-timedelta(minutes=10),left_at=start,policy=policy,context={**marker,'active_seconds':600},dirty=False)
        visits.append(fill)
        cursor=start;hold_row=None
        for i,hours in enumerate(lengths,1):
            category=['approval','approval','implementation','verification'][i-1]
            end=None if ongoing and i==len(lengths) else add_service_seconds(cursor,hours*3600,policy)
            if hold and i==len(lengths) and not ongoing: end=add_service_seconds(end,2*3600,policy)
            visit=TicketNodeVisit(tenant_id=tenant,ticket_id=record.id,sn=record.sn,workflow_id=flow.id,version_id=version.id,node_id=nodes[i].id,node_name=nodes[i].name,node_type='normal',workflow_name='演示·'+key,category=category,category_name={'approval':'审批','implementation':'实施','verification':'验证'}[category],entered_at=cursor,left_at=end,exit_reason='accept' if end else '',raw_seconds=(end-cursor).total_seconds() if end else None,policy=policy,context=marker,dirty=False)
            visits.append(visit)
            if hold and i==len(lengths):
                lower=add_service_seconds(cursor,(1 if ongoing else min(.5,hours/2))*3600,policy)
                upper=None if ongoing else add_service_seconds(lower,2*3600,policy)
                from apps.ticket.sla_models import TicketHold
                hold_row=TicketHold(tenant_id=tenant,ticket_id=record.id,visit=visit,scope='ticket',reason='演示：等待外部资源',note='[演示] 挂起区间不计入SLA',started_at=lower,ended_at=upper,started_by=owner.id,ended_by=owner.id if upper else None)
            if end:
                event(nodes[i],edges[i],end,'accept',staff[category]);cursor=end
        if not ongoing:
            visits.append(TicketNodeVisit(tenant_id=tenant,ticket_id=record.id,sn=record.sn,workflow_id=flow.id,version_id=version.id,node_id=nodes[5].id,node_name='结束',node_type='end',workflow_name='演示·'+key,category='end',category_name='结束',entered_at=cursor,left_at=cursor,raw_seconds=0,policy=policy,context=marker,dirty=False))
        FlowHistory.objects.bulk_create(histories)
        for history,at in zip(histories,history_times): history.created_at=at;history.updated_at=at
        FlowHistory.objects.bulk_update(histories,['created_at','updated_at'])
        TicketTimingEvent.objects.bulk_create(events)
        TicketNodeVisit.objects.bulk_create(visits)
        if hold_row:
            from apps.ticket.sla_models import TicketHold
            TicketHold.objects.bulk_create([hold_row])
        for visit in visits:
            if visit.category in staff:
                TicketAssignmentSpan.objects.create(tenant_id=tenant,visit=visit,user_id=staff[visit.category].id,assigned_at=visit.entered_at,ended_at=visit.left_at,completed=bool(visit.left_at),origins=marker)
            calculate_visit(visit,now)
        Record.objects.filter(pk=record.id).update(created_at=start-timedelta(minutes=10),updated_at=now if ongoing else cursor)
        snapshot=freeze(service_dict(standard));snapshot.update(marker)
        TicketSLA.objects.create(tenant_id=tenant,ticket_id=record.id,workflow_id=flow.id,service_id=standard.id,snapshot=snapshot,binding='bound',accepted_at=start)
        refresh_ticket(tenant,record.id,now)
        records[code]=(record,cursor,visits)
        return record,cursor,visits
    patterns=[[3,2,5,8],[1,1,9,2],[1,1,5,9],[3,3,7,6],[1,1,4,2],[2,1,6,5]]
    for key in ['vm','dns','lb']:
        scale=templates[key][-1]
        for period,offset in [('基线',25),('改进后',9)]:
            for i in range(6):
                lengths=patterns[i] if period=='基线' else [1,.5,7 if i==1 else 4,5 if i==2 else 1.5]
                start=datetime.combine(today-timedelta(days=offset-i),time(9),ZONE)
                ticket(key,key+'-'+period+'-'+str(i+1),start,[h*scale for h in lengths],hold=i==0)
        for holding in [False,True]:
            start=now-timedelta(days=8) if key=='dns' else now-timedelta(hours=16 if not holding else 14)
            ticket(key,key+('-当前挂起' if holding else '-当前验证超时'),start,[1,1,2] if holding else [1,1,4,1],ongoing=True,hold=holding)
    dns=records['dns-改进后-1'];lb=records['lb-改进后-1']
    child_starts=[min(v.entered_at for v in item[2] if v.node_type=='normal') for item in [dns,lb]]
    parent_start=min(child_starts)-timedelta(hours=2)
    wait=(max(dns[1],lb[1])-min(child_starts)).total_seconds()/3600
    parent=ticket('resource','资源父单',parent_start,[1,1,wait,1])[0]
    batch=insert(ChildTicketBatch,tenant_id=tenant,parent=parent,node=templates['resource'][2][3],active=False,state='completed',config=marker,label=marker)
    for key,child in [('DNS',dns[0]),('LB',lb[0])]:
        Record.objects.filter(pk=child.id).update(parent_ticket_id=parent.id,parent_ticket_node_id=templates['resource'][2][3].id)
        insert(ChildTicketTask,tenant_id=tenant,batch=batch,task_key=key,name='演示·'+key+'子任务',child=child,child_id_snapshot=child.id,state='finished',payload={},label=marker)
    base_start=(today-timedelta(days=30)).isoformat();base_end=(today-timedelta(days=11)).isoformat()
    after_start=(today-timedelta(days=10)).isoformat();after_end=(today-timedelta(days=1)).isoformat()
    common={'start':base_start,'end':today.isoformat(),'mode':'finished','basis':'closed','dimension':'service','chart':'bar','metric':'rate'}
    report_specs=[('演示·服务总体',common),('演示·虚机阶段对比',{**common,'service':'DEMO_VM','start':after_start,'end':after_end,'dimension':'stage','comparison':'custom','compare_start':base_start,'compare_end':base_end,'chart':'stacked'}),('演示·验证超时下钻',{**common,'service':'DEMO_VM','mode':'ongoing','basis':'calculated','stage':'verification','dimension':'node','status':'overdue','metric':'overdue'}),('演示·工作日历耗时',{**common,'service':'DEMO_DNS','dimension':'stage','metric':'p90'}),('演示·挂起与积压',{**common,'mode':'ongoing','basis':'submitted','metric':'backlog','chart':'distribution'})]
    saved=[]
    for name,config in report_specs:
        report=save_report(tenant,owner.id,{'name':name,'visibility':'management','config':config});saved.append({'id':str(report.id),'name':name})
    plan_config={**common,'service':'DEMO_VM','start':base_start,'end':base_end,'dimension':'service'}
    improvement=create_improvement(tenant,owner.id,'loonflow',{'name':'演示·缩短虚机验证等待','problem':'[演示] 基线中审批与验证等待较长，数据全部为合成回放样例。','target':'演示：降低P90与验证超时，不放宽SLA目标','deadline':(today+timedelta(days=7)).isoformat(),'owner_id':str(owner.id),'config':plan_config})
    improvement=update_improvement(tenant,owner.id,'loonflow',{'id':str(improvement.id),'revision':1,'operation':'do','note':'[演示] 模拟安排验证责任人和交付提醒；不发送实际通知。'})
    improvement=update_improvement(tenant,owner.id,'loonflow',{'id':str(improvement.id),'revision':2,'operation':'check','start':after_start,'end':after_end,'note':'[演示] 用已生成的改进后合成数据回放效果检查，服务目标保持一致。'})
    improvement=update_improvement(tenant,owner.id,'loonflow',{'id':str(improvement.id),'revision':3,'operation':'act','decision':'adopt','reference':'演示流程v1（仅合成数据，不代表真实措施已部署）','note':'[演示] 完成PDCA回放，实际流程与真实SLA均未修改。'})
    report=run(tenant,owner.id,'loonflow',common)
    return {'already_seeded':False,'tenant_id':str(tenant),'tickets':len(records),'finished':sum(not v[0].act_state=='on_going' for v in records.values()),'ongoing':sum(v[0].act_state=='on_going' for v in records.values()),'reports':saved,'improvement_id':str(improvement.id),'baseline':improvement.baseline['summary'],'after':improvement.check_result['result']['summary'],'overall':report['summary'],'baseline_period':[base_start,base_end],'after_period':[after_start,after_end]}
