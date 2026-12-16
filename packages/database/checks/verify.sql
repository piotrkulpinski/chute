DO $$
BEGIN
  IF (SELECT count(*) FROM workspaces JOIN fixture.original USING (id)
      WHERE token_secret = "tokenSecret") <> 3
     OR NOT EXISTS (SELECT FROM workspaces WHERE id = 'ws_a' AND updated_at = '2024-06-02 12:34:56.123+00')
     OR NOT EXISTS (SELECT FROM consents WHERE id = 'cons_test' AND contact_id = 'ct_a' AND topic_keys = '{}')
  THEN RAISE EXCEPTION 'The upgrade changed workspace or consent data';
  END IF;

  IF (SELECT count(*) FROM suppressions) <> 2
     OR NOT EXISTS (SELECT FROM suppressions WHERE id = 'sup_a' AND workspace_id IS NULL AND source_workspace_id = 'ws_a' AND reason = 'bounce')
     OR NOT EXISTS (SELECT FROM suppressions WHERE id = 'sup_c' AND workspace_id = 'ws_a' AND source_workspace_id = 'ws_a' AND reason = 'complaint')
     OR (SELECT array_agg(status::text ORDER BY id) FROM contacts)
        IS DISTINCT FROM ARRAY['unsubscribed', 'bounced', 'pending']
  THEN RAISE EXCEPTION 'The upgrade changed suppression or subscription behavior';
  END IF;
END $$;
