-- A layout key no layout answers to renders the default layout. Clearing it makes the stored
-- value say what renders: the default layout, in the workspace's branding.
UPDATE "workspaces" SET "layout_key" = NULL WHERE "layout_key" <> 'default';
