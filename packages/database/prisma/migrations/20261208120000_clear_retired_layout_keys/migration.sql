-- A layout key no layout answers to renders the default layout. Clearing it makes the stored
-- value say what renders: the default layout, in the workspace's branding.
UPDATE "Workspace" SET "layoutKey" = NULL WHERE "layoutKey" IS NOT NULL AND "layoutKey" <> 'default';
