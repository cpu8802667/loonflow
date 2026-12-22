"""Published workflows and owned drafts share one searchable, paginated catalog."""
import uuid
from django.core.paginator import Paginator
from django.db.models import CharField, Count, F, IntegerField, Q, UUIDField, Value
from django.db.models.fields.json import KeyTextTransform, KeyTransform
from django.db.models.functions import Coalesce
from apps.account.models import User
from apps.workflow.models import BasicInfo, Draft, Permission
from service.exception.custom_common_exception import CustomCommonException


def get_workflow_catalog(tenant_id, operator_id, search_value='', page=1, per_page=10, status='all', grouped=False):
    if status not in ('all', 'published', 'draft'):
        raise CustomCommonException('Invalid workflow status')
    if page < 1 or per_page < 1 or per_page > 100:
        raise CustomCommonException('Invalid pagination')
    user = User.objects.get(tenant_id=tenant_id, id=operator_id)
    published = BasicInfo.objects.filter(tenant_id=tenant_id, version__type='default')
    from service.permission.menu_permission import has_permission
    if user.type != 'admin' and not has_permission(tenant_id, operator_id, 'workflow_manage'):
        from service.workflow.workflow_permission_service import workflow_permission_service_ins
        allowed = workflow_permission_service_ins.get_user_permission_workflow_id_list(tenant_id, operator_id)
        published = published.filter(workflow_id__in=allowed)
    drafts = Draft.objects.filter(tenant_id=tenant_id, creator_id=operator_id, archived=False)
    all_published = published
    if search_value:
        published = published.filter(Q(name__icontains=search_value) | Q(description__icontains=search_value))
        drafts = drafts.filter(Q(title__icontains=search_value) | Q(content__basicInfo__description__icontains=search_value))
    fields = ['id', 'workflow_id', 'name', 'description', 'created_at', 'updated_at', 'status', 'catalog_version', 'draft_revision']
    published_rows = published.annotate(status=Value('published', output_field=CharField()),
        catalog_version=F('version__name'), draft_revision=Value(0, output_field=IntegerField())).values(*fields)
    draft_rows = drafts.annotate(workflow_id=Coalesce('source_workflow_id', Value(uuid.UUID(int=0)), output_field=UUIDField()),
        name=F('title'), description=Coalesce(KeyTextTransform('description', KeyTransform('basicInfo', 'content')), Value(''), output_field=CharField()),
        status=Value('draft', output_field=CharField()), catalog_version=F('source_version'), draft_revision=F('revision')).values(*fields)
    rows = published_rows if status == 'published' else draft_rows if status == 'draft' else published_rows.union(draft_rows, all=True)
    if grouped:
        from apps.workflow.models import Record
        buckets = {}
        # Group compact metadata only; draft JSON contents are never loaded.
        for row in rows.order_by('-updated_at', 'id'):
            key = str(row['workflow_id']) if row['workflow_id'].int else 'draft:' + str(row['id'])
            bucket = buckets.setdefault(key, {'row': row, 'count': 0, 'latest': row['updated_at']})
            if row['status'] == 'draft':
                bucket['count'] += 1
            elif bucket['row']['status'] != 'published':
                bucket['row'] = row
        ids = [bucket['row']['workflow_id'] for bucket in buckets.values() if bucket['row']['workflow_id'].int]
        states = dict(Record.objects.filter(tenant_id=tenant_id, id__in=ids).values_list('id', 'is_active'))
        published_metadata = {row['workflow_id']: row for row in all_published.filter(workflow_id__in=ids).annotate(
            status=Value('published', output_field=CharField()), catalog_version=F('version__name'), draft_revision=Value(0, output_field=IntegerField())).values(*fields)}
        counts = dict(Draft.objects.filter(tenant_id=tenant_id, creator_id=operator_id, archived=False, source_workflow_id__in=ids)
            .values('source_workflow_id').annotate(total=Count('id')).values_list('source_workflow_id', 'total'))
        records = []
        for bucket in buckets.values():
            row = dict(published_metadata.get(bucket['row']['workflow_id'], bucket['row']))
            row['draft_count'] = counts.get(row['workflow_id'], bucket['count'])
            row['is_active'] = states.get(row['workflow_id'], True)
            row['updated_at'] = bucket['latest']
            records.append(row)
        rows = sorted(records, key=lambda row: (row['updated_at'], str(row['id'])), reverse=True)
        paginator = Paginator(rows, per_page)
    else:
        paginator = Paginator(rows.order_by('-updated_at', 'id'), per_page)
    current = paginator.get_page(page)
    result = []
    for row in current.object_list:
        row['version'] = row.pop('catalog_version')
        result.append(row)
    return dict(workflow_info_list=result, total=paginator.count, page=current.number, per_page=per_page)
