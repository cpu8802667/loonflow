"""Private, versioned JSON drafts. Incomplete workflows never touch published tables."""
import json
import uuid
from django.db import transaction
from django.http import JsonResponse
from django.core.exceptions import ValidationError
from apps.loon_base_view import BaseView
from apps.workflow.models import Draft, DraftRevision
from service.permission.user_permission import user_permission_check
from service.workflow.workflow_permission_service import workflow_permission_service_ins
from service.exception.custom_common_exception import CustomCommonException

MAX_CONTENT_BYTES = 2 * 1024 * 1024


def owned(request):
    return Draft.objects.filter(tenant_id=request.META['HTTP_TENANTID'], creator_id=request.META['HTTP_USERID'])


def serialize(draft, full=False):
    result = dict(id=str(draft.id), title=draft.title, source_workflow_id=str(draft.source_workflow_id) if draft.source_workflow_id else None,
                  source_version=draft.source_version, revision=draft.revision, archived=draft.archived,
                  updated_at=draft.updated_at.isoformat())
    if full:
        # Opaque JSON string preserves user-defined field keys through the Axios case converters.
        result['content_json'] = json.dumps(draft.content, ensure_ascii=False)
    return result


def response(code=0, data=None, msg='', status=200):
    return JsonResponse(dict(code=code, data=data or {}, msg=msg), status=status)


class WorkflowDraftsView(BaseView):
    @user_permission_check('workflow_admin')
    def get(self, request):
        drafts = owned(request).order_by('-updated_at')
        if request.GET.get('draft_id'):
            try:
                drafts = drafts.filter(id=uuid.UUID(request.GET['draft_id']))
            except ValueError:
                return response(-1, msg='Invalid draft id', status=400)
        source = request.GET.get('source_workflow_id')
        if source:
            try:
                source_id = uuid.UUID(source)
            except ValueError:
                return response(-1, msg='Invalid workflow id', status=400)
            drafts = drafts.filter(source_workflow_id=None if source_id.int == 0 else source_id)
        if 'source_version' in request.GET:
            drafts = drafts.filter(source_version=request.GET['source_version'])
        if request.GET.get('include_archived') != '1':
            drafts = drafts.filter(archived=False)
        try:
            page = max(1, int(request.GET.get('page', 1)))
        except ValueError:
            return response(-1, msg='Invalid page', status=400)
        return response(data=dict(drafts=[serialize(item) for item in drafts[(page-1)*30:page*30]], total=drafts.count()))


class WorkflowDraftDetailView(BaseView):
    @user_permission_check('workflow_admin')
    def delete(self, request, draft_id):
        with transaction.atomic():
            draft = owned(request).select_for_update().filter(id=draft_id, archived=False).first()
            if not draft:
                return response(-1, msg='草稿不存在或已删除', status=404)
            expected = json.loads(request.body or '{}').get('revision')
            if type(expected) is not int or expected != draft.revision:
                return response(-1, msg='草稿已更新，请刷新后再删除', status=409)
            # Keep a tombstone so an open editor cannot recreate a deleted draft.
            draft.archived = True
            draft.revision += 1
            draft.save(update_fields=['archived', 'revision', 'updated_at'])
        return response()

    @user_permission_check('workflow_admin')
    def get(self, request, draft_id):
        draft = owned(request).filter(id=draft_id).first()
        if not draft:
            return response(-1, msg='Draft not found', status=404)
        if request.GET.get('history') == '1':
            return response(data=dict(snapshots=[dict(revision=s.revision, created_at=s.created_at.isoformat())
                for s in draft.snapshots.order_by('-revision')]))
        revision = request.GET.get('revision')
        if revision:
            try:
                snapshot = draft.snapshots.get(revision=int(revision))
            except (ValueError, DraftRevision.DoesNotExist):
                return response(-1, msg='Snapshot not found', status=404)
            result = serialize(draft, full=True)
            result.update(content_json=json.dumps(snapshot.content, ensure_ascii=False), snapshot_revision=snapshot.revision)
            return response(data=dict(draft=result))
        return response(data=dict(draft=serialize(draft, full=True)))

    @user_permission_check('workflow_admin')
    def put(self, request, draft_id):
        if len(request.body) > MAX_CONTENT_BYTES * 2:
            return response(-1, msg='Draft exceeds size limit', status=400)
        try:
            body = json.loads(request.body)
            expected = body['revision']
            if type(expected) is not int or expected < 0:
                raise ValueError('Invalid revision')
            if body.get('archive') is True:
                content = None
            else:
                raw = body['content_json']
                if not isinstance(raw, str) or len(raw.encode('utf-8')) > MAX_CONTENT_BYTES:
                    raise ValueError('Draft exceeds size limit')
                content = json.loads(raw)
                if not isinstance(content, dict):
                    raise ValueError('Draft must be a JSON object')
                for key in ['basicInfo', 'formSchema', 'processSchema', 'advancedSchema']:
                    if not isinstance(content.get(key), dict):
                        raise ValueError('Invalid draft structure')
                if not isinstance(content['formSchema'].get('componentInfoList'), list) or not all(
                    isinstance(content['processSchema'].get(key), list) for key in ['nodeInfoList', 'edgeInfoList']):
                    raise ValueError('Invalid draft collections')
                if expected == 0 and (content.get('importedWorkflow') or content.get('importAsNewVersion')):
                    info = content['advancedSchema'].get('permissionInfo')
                    if not isinstance(info, dict):
                        return response(-1, msg='缺少目标环境管理员配置')
                    workflow_permission_service_ins.validate_import_admins(request.META['HTTP_TENANTID'], {
                        'admin_id_list': info.get('adminIdList', []),
                        'admin_role_id_list': info.get('adminRoleIdList', []),
                    })
            source = body.get('source_workflow_id')
            source = uuid.UUID(source) if source else None
            if source and source.int == 0:
                source = None
            version = body.get('source_version', '')
            if not isinstance(version, str) or len(version) > 50:
                raise ValueError('Invalid version')
        except CustomCommonException as exc:
            return response(-1, msg=str(exc))
        except (KeyError, ValueError, TypeError, ValidationError):
            return response(-1, msg='Invalid draft payload', status=400)
        with transaction.atomic():
            # Locking the existing owner row also serializes first-save requests for the same UUID.
            from apps.account.models import User
            User.objects.select_for_update().get(tenant_id=request.META['HTTP_TENANTID'], id=request.META['HTTP_USERID'])
            draft = owned(request).select_for_update().filter(id=draft_id).first()
            if not draft:
                if expected != 0 or content is None:
                    return response(-1, msg='Draft not found', status=404)
                if Draft.objects.filter(id=draft_id).exists():
                    return response(-1, msg='Draft not found', status=404)
                draft = Draft(id=draft_id, tenant_id=request.META['HTTP_TENANTID'], creator_id=request.META['HTTP_USERID'],
                              source_workflow_id=source, source_version=version, revision=0)
            if content is not None and draft.revision > expected and draft.content == content and not draft.archived:
                return response(data=dict(draft=serialize(draft, full=True)))
            if draft.revision != expected or draft.archived:
                return response(-1, data=dict(current_revision=draft.revision), msg='Draft changed in another window; save a copy or reload', status=409)
            if content is None:
                draft.archived = True
                draft.revision += 1
                draft.save()
            elif draft.content != content or draft.revision == 0:
                title = content['basicInfo'].get('name', '')
                draft.title = str(title or '')[:200]
                draft.content = content
                draft.revision += 1
                draft.save()
                DraftRevision.objects.create(draft=draft, revision=draft.revision, content=content)
            return response(data=dict(draft=serialize(draft, full=True)))
