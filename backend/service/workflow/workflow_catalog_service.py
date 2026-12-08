"""Published workflows and owned drafts share one searchable, paginated catalog."""
import uuid
from django.core.paginator import Paginator
from django.db.models import CharField, F, IntegerField, Q, UUIDField, Value
from django.db.models.fields.json import KeyTextTransform, KeyTransform
from django.db.models.functions import Coalesce
from apps.account.models import User
from apps.workflow.models import BasicInfo, Draft, Permission
from service.exception.custom_common_exception import CustomCommonException


def get_workflow_catalog(tenant_id, operator_id, search_value='', page=1, per_page=10, status='all'):
    if status not in ('all', 'published', 'draft'):
        raise CustomCommonException('Invalid workflow status')
    if page < 1 or per_page < 1 or per_page > 100:
        raise CustomCommonException('Invalid pagination')
    user = User.objects.get(tenant_id=tenant_id, id=operator_id)
    published = BasicInfo.objects.filter(tenant_id=tenant_id, version__type='default')
    if user.type != 'admin':
        allowed = Permission.objects.filter(tenant_id=tenant_id, permission='admin', target_type='user',
            target=str(operator_id), version__type='default').values('workflow_id')
        published = published.filter(workflow_id__in=allowed)
    drafts = Draft.objects.filter(tenant_id=tenant_id, creator_id=operator_id, archived=False)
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
    paginator = Paginator(rows.order_by('-updated_at', 'id'), per_page)
    current = paginator.get_page(page)
    result = []
    for row in current.object_list:
        row['version'] = row.pop('catalog_version')
        result.append(row)
    return dict(workflow_info_list=result, total=paginator.count, page=current.number, per_page=per_page)
