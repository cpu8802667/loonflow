import json
import uuid
from django.test import TestCase, RequestFactory
from apps.account.models import User
from apps.workflow.models import Draft, DraftRevision, Record, Node
from apps.workflow.draft_views import WorkflowDraftsView, WorkflowDraftDetailView


class WorkflowDraftTests(TestCase):
    def setUp(self):
        self.tenant = uuid.uuid4()
        self.user = User.objects.create(tenant_id=self.tenant, email='draft@example.com', type='admin')
        self.draft_id = uuid.uuid4()
        self.data = dict(basicInfo=dict(name='', version=''), formSchema=dict(componentInfoList=[]),
                         processSchema=dict(nodeInfoList=[], edgeInfoList=[]), advancedSchema={})

    def request(self, method, body=None, query='', draft_id=None, user=None):
        actor = user or self.user
        factory = RequestFactory()
        req = getattr(factory, method)('/' + query, data=json.dumps(body) if body is not None else None,
                                       content_type='application/json') if method != 'get' else factory.get('/' + query)
        req.META.update(HTTP_TENANTID=str(actor.tenant_id), HTTP_USERID=str(actor.id), HTTP_EMAIL=actor.email, HTTP_APPNAME='loonflow')
        view = WorkflowDraftDetailView if draft_id else WorkflowDraftsView
        response = view.as_view()(req, **({'draft_id': draft_id} if draft_id else {}))
        return response.status_code, json.loads(response.content)

    def save(self, revision=0, content=None, draft_id=None):
        return self.request('put', dict(revision=revision, content_json=json.dumps(content or self.data),
                            source_workflow_id='00000000-0000-0000-0000-000000000000'), draft_id=draft_id or self.draft_id)

    def test_incomplete_draft_saves_without_publishing_anything(self):
        status, result = self.save()
        self.assertEqual(status, 200)
        self.assertEqual(result['data']['draft']['revision'], 1)
        self.assertEqual(Record.objects.count(), 0)
        self.assertEqual(Node.objects.count(), 0)
        self.assertEqual(DraftRevision.objects.count(), 1)

    def test_roundtrip_preserves_arbitrary_field_keys_and_temp_ids(self):
        self.data['processSchema']['nodeInfoList'] = [{'id':'temp_123','props':{'fieldPermissions':{'some_CUSTOM_key':'hidden'}}}]
        self.save()
        _, result = self.request('get', draft_id=self.draft_id)
        self.assertEqual(json.loads(result['data']['draft']['content_json']), self.data)

    def test_history_is_retained_and_can_be_read(self):
        self.save()
        self.data['basicInfo']['name'] = 'Changed'
        self.save(1)
        self.assertEqual(DraftRevision.objects.count(), 2)
        _, result = self.request('get', query='?revision=1', draft_id=self.draft_id)
        self.assertEqual(json.loads(result['data']['draft']['content_json'])['basicInfo']['name'], '')
        self.assertEqual(result['data']['draft']['revision'], 2)

    def test_stale_write_does_not_overwrite_newer_content(self):
        self.save()
        self.data['basicInfo']['name'] = 'New'
        self.save(1)
        self.data['basicInfo']['name'] = 'Stale'
        status, _ = self.save(1)
        self.assertEqual(status, 409)
        self.assertEqual(Draft.objects.get().content['basicInfo']['name'], 'New')

    def test_retry_after_lost_response_is_idempotent(self):
        self.save()
        status, result = self.save()
        self.assertEqual(status, 200)
        self.assertEqual(result['data']['draft']['revision'], 1)
        self.assertEqual(DraftRevision.objects.count(), 1)

    def test_owner_and_tenant_isolation_including_snapshots(self):
        self.save()
        for tenant in [self.tenant, uuid.uuid4()]:
            actor = User.objects.create(tenant_id=tenant, email=f'{tenant}@example.com', type='admin')
            self.assertEqual(self.request('get', draft_id=self.draft_id, user=actor)[0], 404)
            self.assertEqual(self.request('get', query='?history=1', draft_id=self.draft_id, user=actor)[0], 404)
            self.assertEqual(self.request('get', user=actor)[1]['data']['total'], 0)

    def test_archive_retains_data_but_hides_from_active_list(self):
        self.save()
        status, _ = self.request('put', dict(revision=1, archive=True), draft_id=self.draft_id)
        self.assertEqual(status, 200)
        self.assertEqual(DraftRevision.objects.count(), 1)
        self.assertEqual(self.request('get')[1]['data']['total'], 0)
        self.assertEqual(self.request('get', query='?include_archived=1')[1]['data']['total'], 1)
        self.assertEqual(self.save(2)[0], 409)

    def test_normal_user_cannot_save_or_list(self):
        actor = User.objects.create(tenant_id=self.tenant, email='normal@example.com', type='normal')
        self.assertEqual(self.request('get', user=actor)[1]['code'], -1)
        self.assertEqual(Draft.objects.count(), 0)

    def test_invalid_payload_is_rejected(self):
        for body in [{}, {'revision':True, 'content_json':'{}'}, {'revision':0,'content_json':'[]'}, {'revision':0,'content_json':'{"basicInfo":{}}'}]:
            self.assertEqual(self.request('put', body, draft_id=self.draft_id)[0], 400)

    def test_import_requires_current_tenant_active_administrators(self):
        from apps.account.models import Role, UserRole
        self.data['importedWorkflow'] = True
        role = Role.objects.create(tenant_id=self.tenant, kind='ticket')
        menu = Role.objects.create(tenant_id=self.tenant, kind='menu')
        inactive = User.objects.create(tenant_id=self.tenant, email='disabled@example.invalid', is_active=False)
        foreign = User.objects.create(tenant_id=uuid.uuid4(), email='foreign@example.invalid')
        for info in [{}, {'adminIdList':[str(foreign.id)]}, {'adminIdList':[str(inactive.id)]},
                     {'adminRoleIdList':[str(menu.id)]}, {'adminRoleIdList':[str(role.id)]}]:
            self.data['advancedSchema']['permissionInfo'] = info
            self.assertEqual(self.save()[1]['code'], -1)
            self.assertFalse(Draft.objects.exists())
        UserRole.objects.create(tenant_id=self.tenant, user=self.user, role=role)
        self.assertEqual(self.save()[1]['code'], 0)
