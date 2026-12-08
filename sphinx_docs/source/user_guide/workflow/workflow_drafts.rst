Workflow drafts and recovery
============================

The workflow editor supports saving incomplete designs without publishing them.
Use **Save draft** at any point. A successful database save is displayed with a
save time. **My drafts** lists the current user's database drafts, including
history and an optional archive view. Drafts are private to the user and tenant.

Saving and recovery
-------------------

* Edits are backed up immediately in browser storage, isolated by account,
  workflow, version, draft and editing session.
* After five seconds without editing, the editor synchronizes to PostgreSQL.
  While continuously editing, it also attempts a save every thirty seconds.
* Network failures retain the browser copy and retry automatically. A browser
  storage failure is displayed explicitly. JSON export/import is available in
  **My drafts** for an additional portable recovery copy (maximum 2 MB).
* Reopening an editor offers recovery before editing begins. A newer local copy
  is preferred over the last database save. Original legacy browser drafts are
  preserved and offered for recovery.
* Database revisions prevent stale tabs from overwriting newer content. When a
  conflict occurs, save a separate copy or reload from **My drafts**.
* Each changed database save creates an immutable historical snapshot. Restoring
  a historical snapshot creates a later revision; archived drafts restore into
  separate copies. Drafts and snapshots are not automatically deleted.
* Publishing retains full validation and archives the saved draft on success.
  Draft saves do not modify executable workflow tables or running tickets.

Deployment
----------

Run ``python manage.py migrate`` from the backend directory before using drafts.
The additional tables are ``workflow_draft`` and ``workflow_draftrevision``.
Existing workflow and ticket rows are unchanged by this migration.

Database backup
---------------

On the prepared Windows development environment, run from the repository root::

    .\backend\venv\Scripts\python.exe scripts\backup_development_database.py

The default destination is ``D:\loonflow-backups``. Override it with
``--output-dir``. The script reads the active Django database settings and passes
credentials only through the child process environment. Each backup has a unique
filename. It is finalized only after ``pg_restore --list`` verifies the archive;
existing backups are never deleted. This check verifies archive structure, not a
full disaster-recovery restore. Keep another copy on a different disk or backup
system to protect against loss of the local drive.

Draft API
---------

* ``GET /api/v1.0/workflows/drafts`` lists owned drafts (30 per page).
* ``GET /api/v1.0/workflows/drafts/{uuid}`` reads a draft.
* Append ``?history=1`` to list snapshots, or ``?revision=N`` to read one.
* ``PUT /api/v1.0/workflows/drafts/{uuid}`` saves an opaque ``content_json`` string,
  the expected ``revision``, ``source_workflow_id`` and ``source_version``.
  First saves use a client-generated UUID and revision 0. HTTP 409 denotes a
  conflict; the client must not automatically overwrite the newer revision.
* A PUT containing ``archive: true`` and the expected revision archives a draft.
  There is no hard-delete API.
