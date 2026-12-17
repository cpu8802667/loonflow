import uuid
from datetime import timedelta
from django.test import TestCase
from apps.account.models import User
from apps.workflow.models import Record, Version, BasicInfo, Draft, Permission
from service.workflow.workflow_catalog_service import get_workflow_catalog


class WorkflowCatalogTests(TestCase):
    def setUp(self):
        self.tenant = uuid.uuid4()
        self.admin = User.objects.create(tenant_id=self.tenant, email='catalog@example.com', type='admin')
        self.workflow = Record.objects.create(tenant_id=self.tenant)
        self.version = Version.objects.create(tenant_id=self.tenant, workflow=self.workflow, name='V1', type='default')
        BasicInfo.objects.create(tenant_id=self.tenant, workflow=self.workflow, version=self.version, name='Published flow', description='Published description')
        self.draft = Draft.objects.create(tenant_id=self.tenant, creator_id=self.admin.id, title='Draft flow',
            content={'basicInfo': {'description':'Draft description'}}, revision=2)
        # Windows clock resolution can give consecutive inserts the same timestamp.
        published = BasicInfo.objects.get(workflow=self.workflow)
        Draft.objects.filter(id=self.draft.id).update(updated_at=published.updated_at + timedelta(seconds=1))

    def catalog(self, **kwargs):
        return get_workflow_catalog(self.tenant, self.admin.id, **kwargs)

    def test_both_statuses_returned_with_real_total_and_pagination(self):
        result = self.catalog(per_page=1)
        self.assertEqual(result['total'], 2)
        self.assertEqual(len(result['workflow_info_list']), 1)
        self.assertEqual(result['workflow_info_list'][0]['status'], 'draft')
        next_page = self.catalog(page=2, per_page=1)
        self.assertEqual(next_page['workflow_info_list'][0]['status'], 'published')

    def test_filter_and_search_apply_before_pagination(self):
        self.assertEqual(self.catalog(status='draft')['total'], 1)
        self.assertEqual(self.catalog(status='published')['total'], 1)
        result = self.catalog(search_value='Draft description')
        self.assertEqual(result['total'], 1)
        self.assertEqual(result['workflow_info_list'][0]['description'], 'Draft description')
        self.assertEqual(self.catalog(search_value='Not found')['total'], 0)

    def test_archived_foreign_user_and_tenant_drafts_not_exposed(self):
        Draft.objects.create(tenant_id=self.tenant, creator_id=uuid.uuid4(), title='Another owner')
        Draft.objects.create(tenant_id=uuid.uuid4(), creator_id=self.admin.id, title='Another tenant')
        Draft.objects.create(tenant_id=self.tenant, creator_id=self.admin.id, archived=True, title='Archive')
        self.assertEqual(self.catalog(status='draft')['total'], 1)

    def test_draft_of_existing_workflow_keeps_separate_status_and_source(self):
        self.draft.source_workflow_id = self.workflow.id
        self.draft.source_version = 'V1'
        self.draft.save()
        result = self.catalog()
        row = next(row for row in result['workflow_info_list'] if row['status'] == 'draft')
        self.assertEqual(row['workflow_id'], self.workflow.id)
        self.assertEqual(row['version'], 'V1')
        self.assertEqual(row['draft_revision'], 2)
        self.assertEqual(result['total'], 2)

    def test_workflow_admin_sees_only_authorized_published_workflows(self):
        actor = User.objects.create(tenant_id=self.tenant, email='manager@example.com', type='workflow_admin')
        result = get_workflow_catalog(self.tenant, actor.id)
        self.assertEqual(result['total'], 0)
        Permission.objects.create(tenant_id=self.tenant, workflow=self.workflow, version=self.version,
                                  permission='admin', target_type='user', target=str(actor.id))
        self.assertEqual(get_workflow_catalog(self.tenant, actor.id)['total'], 1)
