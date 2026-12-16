-- Only the previous runner's completion record matters to the upgrade.
CREATE TABLE "_prisma_migrations" (migration_name text, finished_at timestamptz, rolled_back_at timestamptz);
INSERT INTO "_prisma_migrations" VALUES ('20261216115552_simplify_workspace_icons', now(), NULL);

CREATE SCHEMA fixture;
CREATE TABLE fixture.original AS SELECT id, "tokenSecret" FROM "Workspace";
INSERT INTO "Consent" (id, email, "workspaceId", "contactId", method)
VALUES ('cons_test', 'reader@example.com', 'ws_a', 'ct_a', 'api');
