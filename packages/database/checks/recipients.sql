INSERT INTO "Workspace" (id, name, slug, "updatedAt") VALUES
  ('ws_a', 'First', 'first', '2024-06-02 12:34:56.123'),
  ('ws_b', 'Second', 'second', now()),
  ('ws_c', 'Third', 'third', now());

INSERT INTO "Contact" (id, "workspaceId", email, status, "updatedAt") VALUES
  ('ct_a', 'ws_a', 'reader@example.com', 'unsubscribed', now()),
  ('ct_b', 'ws_b', 'reader@example.com', 'active', now()),
  ('ct_c', 'ws_c', 'reader@example.com', 'pending', now());

INSERT INTO "Suppression" (id, "workspaceId", email, reason, "createdAt") VALUES
  ('sup_a', 'ws_a', 'reader@example.com', 'bounce', '2024-01-01'),
  ('sup_b', 'ws_b', 'reader@example.com', 'bounce', '2024-01-02'),
  ('sup_c', 'ws_a', 'other@example.com', 'complaint', now());
