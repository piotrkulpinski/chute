-- A database with the original tables must have the complete legacy schema.
-- Any missing column or invalid relationship aborts the whole migration.
DO $migration$
BEGIN
IF to_regclass('public."Workspace"') IS NOT NULL THEN
  IF NOT EXISTS (SELECT 1 FROM "_prisma_migrations"
    WHERE migration_name = '20261216115552_simplify_workspace_icons'
    AND finished_at IS NOT NULL AND rolled_back_at IS NULL)
    OR EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL)
  THEN
    RAISE EXCEPTION 'Finish the previous release migrations before upgrading';
  END IF;

  ALTER TABLE "Account" DROP CONSTRAINT "Account_userId_fkey";
  ALTER TABLE "ApiKey" DROP CONSTRAINT "ApiKey_createdById_fkey";
  ALTER TABLE "ApiKey" DROP CONSTRAINT "ApiKey_workspaceId_fkey";
  ALTER TABLE "Block" DROP CONSTRAINT "Block_createdById_fkey";
  ALTER TABLE "Broadcast" DROP CONSTRAINT "Broadcast_approvedById_fkey";
  ALTER TABLE "Broadcast" DROP CONSTRAINT "Broadcast_topicId_fkey";
  ALTER TABLE "Broadcast" DROP CONSTRAINT "Broadcast_workspaceId_fkey";
  ALTER TABLE "Consent" DROP CONSTRAINT "Consent_contactId_fkey";
  ALTER TABLE "Consent" DROP CONSTRAINT "Consent_workspaceId_fkey";
  ALTER TABLE "ContactProperty" DROP CONSTRAINT "ContactProperty_workspaceId_fkey";
  ALTER TABLE "Contact" DROP CONSTRAINT "Contact_workspaceId_fkey";
  ALTER TABLE "Domain" DROP CONSTRAINT "Domain_workspaceId_fkey";
  ALTER TABLE "Event" DROP CONSTRAINT "Event_contactId_fkey";
  ALTER TABLE "Event" DROP CONSTRAINT "Event_messageId_fkey";
  ALTER TABLE "Event" DROP CONSTRAINT "Event_workspaceId_fkey";
  ALTER TABLE "Message" DROP CONSTRAINT "Message_broadcastId_fkey";
  ALTER TABLE "Message" DROP CONSTRAINT "Message_contactId_fkey";
  ALTER TABLE "Message" DROP CONSTRAINT "Message_topicId_fkey";
  ALTER TABLE "Message" DROP CONSTRAINT "Message_workspaceId_fkey";
  ALTER TABLE "RateAlert" DROP CONSTRAINT "RateAlert_workspaceId_fkey";
  ALTER TABLE "Segment" DROP CONSTRAINT "Segment_workspaceId_fkey";
  ALTER TABLE "Session" DROP CONSTRAINT "Session_userId_fkey";
  ALTER TABLE "Subscription" DROP CONSTRAINT "Subscription_contactId_fkey";
  ALTER TABLE "Subscription" DROP CONSTRAINT "Subscription_topicId_fkey";
  ALTER TABLE "Subscription" DROP CONSTRAINT "Subscription_workspaceId_fkey";
  ALTER TABLE "SuppressionRemoval" DROP CONSTRAINT "SuppressionRemoval_removedById_fkey";
  ALTER TABLE "SuppressionRemoval" DROP CONSTRAINT "SuppressionRemoval_workspaceId_fkey";
  ALTER TABLE "Suppression" DROP CONSTRAINT "Suppression_eventId_fkey";
  ALTER TABLE "Suppression" DROP CONSTRAINT "Suppression_sourceWorkspaceId_fkey";
  ALTER TABLE "Suppression" DROP CONSTRAINT "Suppression_workspaceId_fkey";
  ALTER TABLE "Topic" DROP CONSTRAINT "Topic_workspaceId_fkey";
  ALTER TABLE "TwoFactor" DROP CONSTRAINT "TwoFactor_userId_fkey";
  ALTER TYPE "BlockAction" RENAME TO "block_action";
  ALTER TYPE "BlockKind" RENAME TO "block_kind";
  ALTER TYPE "BounceType" RENAME TO "bounce_type";
  ALTER TYPE "BroadcastStatus" RENAME TO "broadcast_status";
  ALTER TYPE "ConsentMethod" RENAME TO "consent_method";
  ALTER TYPE "ContactPropertyType" RENAME TO "contact_property_type";
  ALTER TYPE "ContactStatus" RENAME TO "contact_status";
  ALTER TYPE "EventType" RENAME TO "event_type";
  ALTER TYPE "MessageStatus" RENAME TO "message_status";
  ALTER TYPE "RateMetric" RENAME TO "rate_metric";
  ALTER TYPE "RejectReason" RENAME TO "reject_reason";
  ALTER TYPE "SegmentSortDirection" RENAME TO "segment_sort_direction";
  ALTER TYPE "SegmentSortField" RENAME TO "segment_sort_field";
  ALTER TYPE "SesEnforcementStatus" RENAME TO "ses_enforcement_status";
  ALTER TYPE "SkipReason" RENAME TO "skip_reason";
  ALTER TYPE "Stream" RENAME TO "stream";
  ALTER TYPE "SubscriptionSource" RENAME TO "subscription_source";
  ALTER TYPE "SubscriptionStatus" RENAME TO "subscription_status";
  ALTER TYPE "SuppressionReason" RENAME TO "suppression_reason";
  ALTER TYPE "TopicKind" RENAME TO "topic_kind";
  ALTER TYPE "VerificationStatus" RENAME TO "verification_status";
  ALTER INDEX "Account_userId_idx" RENAME TO "accounts_user_id_idx";
  ALTER INDEX "ApiKey_keyHash_key" RENAME TO "api_keys_key_hash_key";
  ALTER INDEX "ApiKey_workspaceId_idx" RENAME TO "api_keys_workspace_id_idx";
  ALTER INDEX "Block_action_kind_value_key" RENAME TO "blocks_action_kind_value_key";
  ALTER INDEX "Block_createdAt_idx" RENAME TO "blocks_created_at_idx";
  ALTER INDEX "Block_createdById_idx" RENAME TO "blocks_created_by_id_idx";
  ALTER INDEX "Broadcast_approvedById_idx" RENAME TO "broadcasts_approved_by_id_idx";
  ALTER INDEX "Broadcast_status_scheduledAt_idx" RENAME TO "broadcasts_status_scheduled_at_idx";
  ALTER INDEX "Broadcast_topicId_idx" RENAME TO "broadcasts_topic_id_idx";
  ALTER INDEX "Broadcast_workspaceId_status_createdAt_idx" RENAME TO "broadcasts_workspace_id_status_created_at_idx";
  ALTER INDEX "Consent_contactId_requestedAt_idx" RENAME TO "consents_contact_id_requested_at_idx";
  ALTER INDEX "Consent_workspaceId_email_idx" RENAME TO "consents_workspace_id_email_idx";
  ALTER INDEX "ContactProperty_workspaceId_name_key" RENAME TO "contact_properties_workspace_id_name_key";
  ALTER INDEX "Contact_email_idx" RENAME TO "contacts_email_idx";
  ALTER INDEX "Contact_workspaceId_createdAt_idx" RENAME TO "contacts_workspace_id_created_at_idx";
  ALTER INDEX "Contact_workspaceId_email_key" RENAME TO "contacts_workspace_id_email_key";
  ALTER INDEX "Contact_workspaceId_status_createdAt_idx" RENAME TO "contacts_workspace_id_status_created_at_idx";
  ALTER INDEX "DisposableDomain_domain_key" RENAME TO "disposable_domains_domain_key";
  ALTER INDEX "Domain_workspaceId_name_stream_key" RENAME TO "domains_workspace_id_name_stream_key";
  ALTER INDEX "Event_contactId_idx" RENAME TO "events_contact_id_idx";
  ALTER INDEX "Event_messageId_idx" RENAME TO "events_message_id_idx";
  ALTER INDEX "Event_workspaceId_externalId_key" RENAME TO "events_workspace_id_external_id_key";
  ALTER INDEX "MailHostCheck_domain_key" RENAME TO "mail_host_checks_domain_key";
  ALTER INDEX "Message_broadcastId_status_id_idx" RENAME TO "messages_broadcast_id_status_id_idx";
  ALTER INDEX "Message_contactId_idx" RENAME TO "messages_contact_id_idx";
  ALTER INDEX "Message_createdAt_idx" RENAME TO "messages_created_at_idx";
  ALTER INDEX "Message_sesMessageId_key" RENAME TO "messages_ses_message_id_key";
  ALTER INDEX "Message_topicId_idx" RENAME TO "messages_topic_id_idx";
  ALTER INDEX "Message_workspaceId_createdAt_idx" RENAME TO "messages_workspace_id_created_at_idx";
  ALTER INDEX "Message_workspaceId_dedupeKey_key" RENAME TO "messages_workspace_id_dedupe_key_key";
  ALTER INDEX "Message_workspaceId_status_createdAt_idx" RENAME TO "messages_workspace_id_status_created_at_idx";
  ALTER INDEX "Message_workspaceId_stream_createdAt_idx" RENAME TO "messages_workspace_id_stream_created_at_idx";
  ALTER INDEX "Message_workspaceId_to_status_idx" RENAME TO "messages_workspace_id_to_status_idx";
  ALTER INDEX "RateAlert_open_key" RENAME TO "rate_alerts_open_key";
  ALTER INDEX "RateAlert_workspaceId_stream_metric_resolvedAt_idx" RENAME TO "rate_alerts_workspace_id_stream_metric_resolved_at_idx";
  ALTER INDEX "Segment_workspaceId_name_key" RENAME TO "segments_workspace_id_name_key";
  ALTER INDEX "SesAccountSnapshot_stream_checkedAt_idx" RENAME TO "ses_account_snapshots_stream_checked_at_idx";
  ALTER INDEX "Session_token_key" RENAME TO "sessions_token_key";
  ALTER INDEX "Session_userId_idx" RENAME TO "sessions_user_id_idx";
  ALTER INDEX "Subscription_contactId_topicId_key" RENAME TO "subscriptions_contact_id_topic_id_key";
  ALTER INDEX "Subscription_topicId_status_idx" RENAME TO "subscriptions_topic_id_status_idx";
  ALTER INDEX "Subscription_workspaceId_idx" RENAME TO "subscriptions_workspace_id_idx";
  ALTER INDEX "SuppressionRemoval_removedById_idx" RENAME TO "suppression_removals_removed_by_id_idx";
  ALTER INDEX "SuppressionRemoval_workspaceId_createdAt_idx" RENAME TO "suppression_removals_workspace_id_created_at_idx";
  ALTER INDEX "Suppression_account_email_key" RENAME TO "suppressions_account_email_key";
  ALTER INDEX "Suppression_email_idx" RENAME TO "suppressions_email_idx";
  ALTER INDEX "Suppression_eventId_idx" RENAME TO "suppressions_event_id_idx";
  ALTER INDEX "Suppression_sourceWorkspaceId_idx" RENAME TO "suppressions_source_workspace_id_idx";
  ALTER INDEX "Suppression_workspaceId_createdAt_idx" RENAME TO "suppressions_workspace_id_created_at_idx";
  ALTER INDEX "Suppression_workspaceId_email_key" RENAME TO "suppressions_workspace_id_email_key";
  ALTER INDEX "Topic_workspaceId_key_key" RENAME TO "topics_workspace_id_key_key";
  ALTER INDEX "TwoFactor_userId_key" RENAME TO "two_factors_user_id_key";
  ALTER INDEX "User_email_key" RENAME TO "users_email_key";
  ALTER INDEX "Verification_identifier_idx" RENAME TO "verifications_identifier_idx";
  ALTER INDEX "Workspace_marketingDomain_key" RENAME TO "workspaces_marketing_domain_key";
  ALTER INDEX "Workspace_publicDomain_key" RENAME TO "workspaces_public_domain_key";
  ALTER INDEX "Workspace_slug_key" RENAME TO "workspaces_slug_key";

  ALTER TABLE "User" RENAME TO "users";
  ALTER TABLE "users" RENAME CONSTRAINT "User_pkey" TO "users_pkey";
  ALTER TABLE "users" RENAME COLUMN "emailVerified" TO "email_verified";
  ALTER TABLE "users" RENAME COLUMN "twoFactorEnabled" TO "two_factor_enabled";
  ALTER TABLE "users" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "users" RENAME COLUMN "updatedAt" TO "updated_at";
  ALTER TABLE "users"
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now(),
    ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';

  ALTER TABLE "Account" RENAME TO "accounts";
  ALTER TABLE "accounts" RENAME CONSTRAINT "Account_pkey" TO "accounts_pkey";
  ALTER TABLE "accounts" RENAME COLUMN "userId" TO "user_id";
  ALTER TABLE "accounts" RENAME COLUMN "accountId" TO "account_id";
  ALTER TABLE "accounts" RENAME COLUMN "providerId" TO "provider_id";
  ALTER TABLE "accounts" RENAME COLUMN "accessToken" TO "access_token";
  ALTER TABLE "accounts" RENAME COLUMN "refreshToken" TO "refresh_token";
  ALTER TABLE "accounts" RENAME COLUMN "idToken" TO "id_token";
  ALTER TABLE "accounts" RENAME COLUMN "accessTokenExpiresAt" TO "access_token_expires_at";
  ALTER TABLE "accounts" RENAME COLUMN "refreshTokenExpiresAt" TO "refresh_token_expires_at";
  ALTER TABLE "accounts" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "accounts" RENAME COLUMN "updatedAt" TO "updated_at";
  ALTER TABLE "accounts"
    ALTER COLUMN "access_token_expires_at" TYPE timestamptz(3) USING "access_token_expires_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "refresh_token_expires_at" TYPE timestamptz(3) USING "refresh_token_expires_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now(),
    ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';

  ALTER TABLE "Session" RENAME TO "sessions";
  ALTER TABLE "sessions" RENAME CONSTRAINT "Session_pkey" TO "sessions_pkey";
  ALTER TABLE "sessions" RENAME COLUMN "userId" TO "user_id";
  ALTER TABLE "sessions" RENAME COLUMN "expiresAt" TO "expires_at";
  ALTER TABLE "sessions" RENAME COLUMN "ipAddress" TO "ip_address";
  ALTER TABLE "sessions" RENAME COLUMN "userAgent" TO "user_agent";
  ALTER TABLE "sessions" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "sessions" RENAME COLUMN "updatedAt" TO "updated_at";
  ALTER TABLE "sessions"
    ALTER COLUMN "expires_at" TYPE timestamptz(3) USING "expires_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now(),
    ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';

  ALTER TABLE "TwoFactor" RENAME TO "two_factors";
  ALTER TABLE "two_factors" RENAME CONSTRAINT "TwoFactor_pkey" TO "two_factors_pkey";
  ALTER TABLE "two_factors" RENAME COLUMN "backupCodes" TO "backup_codes";
  ALTER TABLE "two_factors" RENAME COLUMN "userId" TO "user_id";
  ALTER TABLE "two_factors" RENAME COLUMN "failedVerificationCount" TO "failed_verification_count";
  ALTER TABLE "two_factors" RENAME COLUMN "lockedUntil" TO "locked_until";
  ALTER TABLE "two_factors"
    ALTER COLUMN "locked_until" TYPE timestamptz(3) USING "locked_until" AT TIME ZONE 'UTC';

  ALTER TABLE "Verification" RENAME TO "verifications";
  ALTER TABLE "verifications" RENAME CONSTRAINT "Verification_pkey" TO "verifications_pkey";
  ALTER TABLE "verifications" RENAME COLUMN "expiresAt" TO "expires_at";
  ALTER TABLE "verifications" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "verifications" RENAME COLUMN "updatedAt" TO "updated_at";
  ALTER TABLE "verifications"
    ALTER COLUMN "expires_at" TYPE timestamptz(3) USING "expires_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now(),
    ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';

  ALTER TABLE "Workspace" RENAME TO "workspaces";
  ALTER TABLE "workspaces" RENAME CONSTRAINT "Workspace_pkey" TO "workspaces_pkey";
  ALTER TABLE "workspaces" RENAME COLUMN "publicDomain" TO "public_domain";
  ALTER TABLE "workspaces" RENAME COLUMN "marketingDomain" TO "marketing_domain";
  ALTER TABLE "workspaces" RENAME COLUMN "confirmRedirectUrl" TO "confirm_redirect_url";
  ALTER TABLE "workspaces" RENAME COLUMN "transactionalFrom" TO "transactional_from";
  ALTER TABLE "workspaces" RENAME COLUMN "transactionalReplyTo" TO "transactional_reply_to";
  ALTER TABLE "workspaces" RENAME COLUMN "marketingFrom" TO "marketing_from";
  ALTER TABLE "workspaces" RENAME COLUMN "marketingReplyTo" TO "marketing_reply_to";
  ALTER TABLE "workspaces" RENAME COLUMN "tokenSecret" TO "token_secret";
  ALTER TABLE "workspaces" RENAME COLUMN "layoutKey" TO "layout_key";
  ALTER TABLE "workspaces" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "workspaces" RENAME COLUMN "updatedAt" TO "updated_at";
  ALTER TABLE "workspaces"
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now(),
    ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';

  ALTER TABLE "Domain" RENAME TO "domains";
  ALTER TABLE "domains" RENAME CONSTRAINT "Domain_pkey" TO "domains_pkey";
  ALTER TABLE "domains" RENAME COLUMN "identityStatus" TO "identity_status";
  ALTER TABLE "domains" RENAME COLUMN "dkimStatus" TO "dkim_status";
  ALTER TABLE "domains" RENAME COLUMN "mailFromDomain" TO "mail_from_domain";
  ALTER TABLE "domains" RENAME COLUMN "mailFromStatus" TO "mail_from_status";
  ALTER TABLE "domains" RENAME COLUMN "dnsRecords" TO "dns_records";
  ALTER TABLE "domains" RENAME COLUMN "lastCheckedAt" TO "last_checked_at";
  ALTER TABLE "domains" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "domains" RENAME COLUMN "updatedAt" TO "updated_at";
  ALTER TABLE "domains" RENAME COLUMN "workspaceId" TO "workspace_id";
  ALTER TABLE "domains"
    ALTER COLUMN "last_checked_at" TYPE timestamptz(3) USING "last_checked_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now(),
    ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';

  ALTER TABLE "ApiKey" RENAME TO "api_keys";
  ALTER TABLE "api_keys" RENAME CONSTRAINT "ApiKey_pkey" TO "api_keys_pkey";
  ALTER TABLE "api_keys" RENAME COLUMN "keyHash" TO "key_hash";
  ALTER TABLE "api_keys" RENAME COLUMN "keyHint" TO "key_hint";
  UPDATE "api_keys" SET "scopes" = '{}' WHERE "scopes" IS NULL;
  ALTER TABLE "api_keys" RENAME COLUMN "lastUsedAt" TO "last_used_at";
  ALTER TABLE "api_keys" RENAME COLUMN "revokedAt" TO "revoked_at";
  ALTER TABLE "api_keys" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "api_keys" RENAME COLUMN "workspaceId" TO "workspace_id";
  ALTER TABLE "api_keys" RENAME COLUMN "createdById" TO "created_by_id";
  ALTER TABLE "api_keys"
    ALTER COLUMN "scopes" SET NOT NULL,
    ALTER COLUMN "last_used_at" TYPE timestamptz(3) USING "last_used_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "revoked_at" TYPE timestamptz(3) USING "revoked_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now();

  ALTER TABLE "Block" RENAME TO "blocks";
  ALTER TABLE "blocks" RENAME CONSTRAINT "Block_pkey" TO "blocks_pkey";
  ALTER TABLE "blocks" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "blocks" RENAME COLUMN "createdById" TO "created_by_id";
  ALTER TABLE "blocks"
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now();

  ALTER TABLE "DisposableDomain" RENAME TO "disposable_domains";
  ALTER TABLE "disposable_domains" RENAME CONSTRAINT "DisposableDomain_pkey" TO "disposable_domains_pkey";
  ALTER TABLE "disposable_domains" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "disposable_domains"
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now();

  ALTER TABLE "MailHostCheck" RENAME TO "mail_host_checks";
  ALTER TABLE "mail_host_checks" RENAME CONSTRAINT "MailHostCheck_pkey" TO "mail_host_checks_pkey";
  ALTER TABLE "mail_host_checks" RENAME COLUMN "hasMailHost" TO "has_mail_host";
  ALTER TABLE "mail_host_checks" RENAME COLUMN "checkedAt" TO "checked_at";
  ALTER TABLE "mail_host_checks"
    ALTER COLUMN "checked_at" TYPE timestamptz(3) USING "checked_at" AT TIME ZONE 'UTC';

  ALTER TABLE "Contact" RENAME TO "contacts";
  ALTER TABLE "contacts" RENAME CONSTRAINT "Contact_pkey" TO "contacts_pkey";
  ALTER TABLE "contacts" RENAME COLUMN "firstName" TO "first_name";
  ALTER TABLE "contacts" RENAME COLUMN "lastName" TO "last_name";
  ALTER TABLE "contacts" RENAME COLUMN "lastClickedAt" TO "last_clicked_at";
  ALTER TABLE "contacts" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "contacts" RENAME COLUMN "updatedAt" TO "updated_at";
  ALTER TABLE "contacts" RENAME COLUMN "workspaceId" TO "workspace_id";
  ALTER TABLE "contacts"
    ALTER COLUMN "last_clicked_at" TYPE timestamptz(3) USING "last_clicked_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now(),
    ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC',
    ADD CONSTRAINT "contacts_workspace_id_id_key" UNIQUE ("workspace_id","id");

  ALTER TABLE "ContactProperty" RENAME TO "contact_properties";
  ALTER TABLE "contact_properties" RENAME CONSTRAINT "ContactProperty_pkey" TO "contact_properties_pkey";
  UPDATE "contact_properties" SET "options" = '{}' WHERE "options" IS NULL;
  ALTER TABLE "contact_properties" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "contact_properties" RENAME COLUMN "updatedAt" TO "updated_at";
  ALTER TABLE "contact_properties" RENAME COLUMN "workspaceId" TO "workspace_id";
  ALTER TABLE "contact_properties"
    ALTER COLUMN "options" SET NOT NULL,
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now(),
    ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';

  ALTER TABLE "Topic" RENAME TO "topics";
  ALTER TABLE "topics" RENAME CONSTRAINT "Topic_pkey" TO "topics_pkey";
  ALTER TABLE "topics" RENAME COLUMN "defaultSubscribed" TO "default_subscribed";
  ALTER TABLE "topics" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "topics" RENAME COLUMN "updatedAt" TO "updated_at";
  ALTER TABLE "topics" RENAME COLUMN "deletedAt" TO "deleted_at";
  ALTER TABLE "topics" RENAME COLUMN "workspaceId" TO "workspace_id";
  ALTER TABLE "topics"
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now(),
    ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "deleted_at" TYPE timestamptz(3) USING "deleted_at" AT TIME ZONE 'UTC',
    ADD CONSTRAINT "topics_workspace_id_id_key" UNIQUE ("workspace_id","id");

  ALTER TABLE "Subscription" RENAME TO "subscriptions";
  ALTER TABLE "subscriptions" RENAME CONSTRAINT "Subscription_pkey" TO "subscriptions_pkey";
  ALTER TABLE "subscriptions" RENAME COLUMN "changedAt" TO "changed_at";
  ALTER TABLE "subscriptions" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "subscriptions" RENAME COLUMN "workspaceId" TO "workspace_id";
  ALTER TABLE "subscriptions" RENAME COLUMN "contactId" TO "contact_id";
  ALTER TABLE "subscriptions" RENAME COLUMN "topicId" TO "topic_id";
  ALTER TABLE "subscriptions"
    ALTER COLUMN "changed_at" TYPE timestamptz(3) USING "changed_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "changed_at" SET DEFAULT now(),
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now();

  ALTER TABLE "Consent" RENAME TO "consents";
  ALTER TABLE "consents" RENAME CONSTRAINT "Consent_pkey" TO "consents_pkey";
  ALTER TABLE "consents" RENAME COLUMN "topicKeys" TO "topic_keys";
  UPDATE "consents" SET "topic_keys" = '{}' WHERE "topic_keys" IS NULL;
  ALTER TABLE "consents" RENAME COLUMN "ipAddress" TO "ip_address";
  ALTER TABLE "consents" RENAME COLUMN "userAgent" TO "user_agent";
  ALTER TABLE "consents" RENAME COLUMN "pageUrl" TO "page_url";
  ALTER TABLE "consents" RENAME COLUMN "requestedAt" TO "requested_at";
  ALTER TABLE "consents" RENAME COLUMN "emailedAt" TO "emailed_at";
  ALTER TABLE "consents" RENAME COLUMN "confirmedAt" TO "confirmed_at";
  ALTER TABLE "consents" RENAME COLUMN "workspaceId" TO "workspace_id";
  ALTER TABLE "consents" RENAME COLUMN "contactId" TO "contact_id";
  ALTER TABLE "consents"
    ALTER COLUMN "topic_keys" SET NOT NULL,
    ALTER COLUMN "requested_at" TYPE timestamptz(3) USING "requested_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "requested_at" SET DEFAULT now(),
    ALTER COLUMN "emailed_at" TYPE timestamptz(3) USING "emailed_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "confirmed_at" TYPE timestamptz(3) USING "confirmed_at" AT TIME ZONE 'UTC';

  ALTER TABLE "Segment" RENAME TO "segments";
  ALTER TABLE "segments" RENAME CONSTRAINT "Segment_pkey" TO "segments_pkey";
  ALTER TABLE "segments" RENAME COLUMN "sortField" TO "sort_field";
  ALTER TABLE "segments" RENAME COLUMN "sortDirection" TO "sort_direction";
  ALTER TABLE "segments" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "segments" RENAME COLUMN "updatedAt" TO "updated_at";
  ALTER TABLE "segments" RENAME COLUMN "workspaceId" TO "workspace_id";
  ALTER TABLE "segments"
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now(),
    ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC',
    ADD CONSTRAINT "segments_limit_check" CHECK ("segments"."limit" > 0);

  ALTER TABLE "Broadcast" RENAME TO "broadcasts";
  ALTER TABLE "broadcasts" RENAME CONSTRAINT "Broadcast_pkey" TO "broadcasts_pkey";
  ALTER TABLE "broadcasts" RENAME COLUMN "scheduledAt" TO "scheduled_at";
  ALTER TABLE "broadcasts" RENAME COLUMN "warmupCap" TO "warmup_cap";
  ALTER TABLE "broadcasts" RENAME COLUMN "segmentId" TO "segment_id";
  ALTER TABLE "broadcasts" RENAME COLUMN "approvedAt" TO "approved_at";
  ALTER TABLE "broadcasts" RENAME COLUMN "cancelledAt" TO "cancelled_at";
  ALTER TABLE "broadcasts" RENAME COLUMN "statusReason" TO "status_reason";
  UPDATE "broadcasts" SET "links" = '{}' WHERE "links" IS NULL;
  ALTER TABLE "broadcasts" RENAME COLUMN "recipientCount" TO "recipient_count";
  ALTER TABLE "broadcasts" RENAME COLUMN "startedAt" TO "started_at";
  ALTER TABLE "broadcasts" RENAME COLUMN "sentAt" TO "sent_at";
  ALTER TABLE "broadcasts" RENAME COLUMN "safetyStopFrom" TO "safety_stop_from";
  ALTER TABLE "broadcasts" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "broadcasts" RENAME COLUMN "updatedAt" TO "updated_at";
  ALTER TABLE "broadcasts" RENAME COLUMN "workspaceId" TO "workspace_id";
  ALTER TABLE "broadcasts" RENAME COLUMN "topicId" TO "topic_id";
  ALTER TABLE "broadcasts" RENAME COLUMN "approvedById" TO "approved_by_id";
  ALTER TABLE "broadcasts"
    ALTER COLUMN "scheduled_at" TYPE timestamptz(3) USING "scheduled_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "approved_at" TYPE timestamptz(3) USING "approved_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "cancelled_at" TYPE timestamptz(3) USING "cancelled_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "links" SET NOT NULL,
    ALTER COLUMN "links" SET DEFAULT '{}',
    ALTER COLUMN "started_at" TYPE timestamptz(3) USING "started_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "sent_at" TYPE timestamptz(3) USING "sent_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "safety_stop_from" TYPE timestamptz(3) USING "safety_stop_from" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now(),
    ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC',
    ADD CONSTRAINT "broadcasts_workspace_id_id_key" UNIQUE ("workspace_id","id"),
    ADD CONSTRAINT "broadcasts_warmup_cap_check" CHECK ("broadcasts"."warmup_cap" > 0),
    ADD CONSTRAINT "broadcasts_recipient_count_check" CHECK ("broadcasts"."recipient_count" >= 0);

  ALTER TABLE "Message" RENAME TO "messages";
  ALTER TABLE "messages" RENAME CONSTRAINT "Message_pkey" TO "messages_pkey";
  ALTER TABLE "messages" RENAME COLUMN "toName" TO "to_name";
  ALTER TABLE "messages" RENAME COLUMN "replyTo" TO "reply_to";
  ALTER TABLE "messages" RENAME COLUMN "templateKey" TO "template_key";
  ALTER TABLE "messages" RENAME COLUMN "dedupeKey" TO "dedupe_key";
  ALTER TABLE "messages" RENAME COLUMN "statusReason" TO "status_reason";
  ALTER TABLE "messages" RENAME COLUMN "skipReason" TO "skip_reason";
  ALTER TABLE "messages" RENAME COLUMN "rejectReason" TO "reject_reason";
  ALTER TABLE "messages" RENAME COLUMN "sesMessageId" TO "ses_message_id";
  ALTER TABLE "messages" RENAME COLUMN "sentAt" TO "sent_at";
  ALTER TABLE "messages" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "messages" RENAME COLUMN "updatedAt" TO "updated_at";
  ALTER TABLE "messages" RENAME COLUMN "workspaceId" TO "workspace_id";
  ALTER TABLE "messages" RENAME COLUMN "contactId" TO "contact_id";
  ALTER TABLE "messages" RENAME COLUMN "topicId" TO "topic_id";
  ALTER TABLE "messages" RENAME COLUMN "broadcastId" TO "broadcast_id";
  ALTER TABLE "messages"
    ALTER COLUMN "sent_at" TYPE timestamptz(3) USING "sent_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now(),
    ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC',
    ADD CONSTRAINT "messages_workspace_id_id_key" UNIQUE ("workspace_id","id"),
    ADD CONSTRAINT "messages_attempts_check" CHECK ("messages"."attempts" >= 0);

  ALTER TABLE "Event" RENAME TO "events";
  ALTER TABLE "events" RENAME CONSTRAINT "Event_pkey" TO "events_pkey";
  ALTER TABLE "events" RENAME COLUMN "bounceType" TO "bounce_type";
  ALTER TABLE "events" RENAME COLUMN "subType" TO "sub_type";
  ALTER TABLE "events" RENAME COLUMN "externalId" TO "external_id";
  ALTER TABLE "events" RENAME COLUMN "occurredAt" TO "occurred_at";
  ALTER TABLE "events" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "events" RENAME COLUMN "workspaceId" TO "workspace_id";
  ALTER TABLE "events" RENAME COLUMN "messageId" TO "message_id";
  ALTER TABLE "events" RENAME COLUMN "contactId" TO "contact_id";
  ALTER TABLE "events"
    ALTER COLUMN "occurred_at" TYPE timestamptz(3) USING "occurred_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now();

  ALTER TABLE "Suppression" RENAME TO "suppressions";
  ALTER TABLE "suppressions" RENAME CONSTRAINT "Suppression_pkey" TO "suppressions_pkey";
  ALTER TABLE "suppressions" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "suppressions" RENAME COLUMN "workspaceId" TO "workspace_id";
  ALTER TABLE "suppressions" RENAME COLUMN "sourceWorkspaceId" TO "source_workspace_id";
  ALTER TABLE "suppressions" RENAME COLUMN "eventId" TO "event_id";
  ALTER TABLE "suppressions"
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now();

  ALTER TABLE "SuppressionRemoval" RENAME TO "suppression_removals";
  ALTER TABLE "suppression_removals" RENAME CONSTRAINT "SuppressionRemoval_pkey" TO "suppression_removals_pkey";
  ALTER TABLE "suppression_removals" RENAME COLUMN "suppressionReason" TO "suppression_reason";
  ALTER TABLE "suppression_removals" RENAME COLUMN "suppressedAt" TO "suppressed_at";
  ALTER TABLE "suppression_removals" RENAME COLUMN "createdAt" TO "created_at";
  ALTER TABLE "suppression_removals" RENAME COLUMN "workspaceId" TO "workspace_id";
  ALTER TABLE "suppression_removals" RENAME COLUMN "removedById" TO "removed_by_id";
  ALTER TABLE "suppression_removals"
    ALTER COLUMN "suppressed_at" TYPE timestamptz(3) USING "suppressed_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "created_at" SET DEFAULT now();

  ALTER TABLE "SesAccountSnapshot" RENAME TO "ses_account_snapshots";
  ALTER TABLE "ses_account_snapshots" RENAME CONSTRAINT "SesAccountSnapshot_pkey" TO "ses_account_snapshots_pkey";
  ALTER TABLE "ses_account_snapshots" RENAME COLUMN "sendingEnabled" TO "sending_enabled";
  ALTER TABLE "ses_account_snapshots" RENAME COLUMN "productionAccessEnabled" TO "production_access_enabled";
  ALTER TABLE "ses_account_snapshots" RENAME COLUMN "enforcementStatus" TO "enforcement_status";
  ALTER TABLE "ses_account_snapshots" RENAME COLUMN "max24HourSend" TO "max24_hour_send";
  ALTER TABLE "ses_account_snapshots" RENAME COLUMN "maxSendRate" TO "max_send_rate";
  ALTER TABLE "ses_account_snapshots" RENAME COLUMN "sentLast24Hours" TO "sent_last24_hours";
  ALTER TABLE "ses_account_snapshots" RENAME COLUMN "checkedAt" TO "checked_at";
  ALTER TABLE "ses_account_snapshots"
    ALTER COLUMN "checked_at" TYPE timestamptz(3) USING "checked_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "checked_at" SET DEFAULT now();

  ALTER TABLE "RateAlert" RENAME TO "rate_alerts";
  ALTER TABLE "rate_alerts" RENAME CONSTRAINT "RateAlert_pkey" TO "rate_alerts_pkey";
  ALTER TABLE "rate_alerts" RENAME COLUMN "openedAt" TO "opened_at";
  ALTER TABLE "rate_alerts" RENAME COLUMN "notifiedAt" TO "notified_at";
  ALTER TABLE "rate_alerts" RENAME COLUMN "resolvedAt" TO "resolved_at";
  ALTER TABLE "rate_alerts" RENAME COLUMN "workspaceId" TO "workspace_id";
  ALTER TABLE "rate_alerts"
    ALTER COLUMN "opened_at" TYPE timestamptz(3) USING "opened_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "opened_at" SET DEFAULT now(),
    ALTER COLUMN "notified_at" TYPE timestamptz(3) USING "notified_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "resolved_at" TYPE timestamptz(3) USING "resolved_at" AT TIME ZONE 'UTC';
ELSE
  CREATE TYPE "public"."block_action" AS ENUM('block', 'allow');
  CREATE TYPE "public"."block_kind" AS ENUM('address', 'domain');
  CREATE TYPE "public"."bounce_type" AS ENUM('permanent', 'transient', 'undetermined');
  CREATE TYPE "public"."broadcast_status" AS ENUM('draft', 'awaiting_approval', 'approved', 'scheduled', 'sending', 'paused', 'sent', 'cancelled');
  CREATE TYPE "public"."consent_method" AS ENUM('double_opt_in', 'import', 'api');
  CREATE TYPE "public"."contact_property_type" AS ENUM('string', 'number', 'boolean', 'date', 'enum');
  CREATE TYPE "public"."contact_status" AS ENUM('pending', 'active', 'unsubscribed', 'bounced', 'complained');
  CREATE TYPE "public"."event_type" AS ENUM('delivery', 'bounce', 'complaint', 'click');
  CREATE TYPE "public"."message_status" AS ENUM('queued', 'sent', 'delivered', 'bounced', 'complained', 'failed', 'skipped');
  CREATE TYPE "public"."rate_metric" AS ENUM('bounce', 'complaint');
  CREATE TYPE "public"."reject_reason" AS ENUM('invalid_format', 'no_mail_host', 'disposable', 'blocked');
  CREATE TYPE "public"."segment_sort_direction" AS ENUM('asc', 'desc');
  CREATE TYPE "public"."segment_sort_field" AS ENUM('signedUpAt', 'lastClickedAt');
  CREATE TYPE "public"."ses_enforcement_status" AS ENUM('healthy', 'probation', 'shutdown', 'unknown');
  CREATE TYPE "public"."skip_reason" AS ENUM('suppressed', 'unsubscribed');
  CREATE TYPE "public"."stream" AS ENUM('transactional', 'marketing');
  CREATE TYPE "public"."subscription_source" AS ENUM('api', 'person', 'complaint', 'confirmation', 'one_click', 'preferences');
  CREATE TYPE "public"."subscription_status" AS ENUM('subscribed', 'unsubscribed');
  CREATE TYPE "public"."suppression_reason" AS ENUM('bounce', 'complaint', 'manual');
  CREATE TYPE "public"."topic_kind" AS ENUM('marketing', 'notification');
  CREATE TYPE "public"."verification_status" AS ENUM('not_started', 'pending', 'success', 'failed', 'temporary_failure');
  CREATE TABLE "accounts" (
    "id" text PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL,
    "account_id" text NOT NULL,
    "provider_id" text NOT NULL,
    "access_token" text,
    "refresh_token" text,
    "id_token" text,
    "access_token_expires_at" timestamp (3) with time zone,
    "refresh_token_expires_at" timestamp (3) with time zone,
    "scope" text,
    "password" text,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp (3) with time zone NOT NULL
  );
  CREATE TABLE "api_keys" (
    "id" text PRIMARY KEY NOT NULL,
    "name" text NOT NULL,
    "key_hash" text NOT NULL,
    "key_hint" text NOT NULL,
    "scopes" text[] NOT NULL,
    "last_used_at" timestamp (3) with time zone,
    "revoked_at" timestamp (3) with time zone,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "workspace_id" text NOT NULL,
    "created_by_id" text
  );
  CREATE TABLE "blocks" (
    "id" text PRIMARY KEY NOT NULL,
    "action" "block_action" DEFAULT 'block' NOT NULL,
    "kind" "block_kind" NOT NULL,
    "value" text NOT NULL,
    "note" text,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "created_by_id" text
  );
  CREATE TABLE "broadcasts" (
    "id" text PRIMARY KEY NOT NULL,
    "subject" text NOT NULL,
    "preheader" text,
    "body" text NOT NULL,
    "status" "broadcast_status" DEFAULT 'draft' NOT NULL,
    "scheduled_at" timestamp (3) with time zone,
    "warmup_cap" integer,
    "segment_id" text,
    "approved_at" timestamp (3) with time zone,
    "cancelled_at" timestamp (3) with time zone,
    "status_reason" text,
    "html" text,
    "text" text,
    "links" text[] DEFAULT '{}' NOT NULL,
    "recipient_count" integer,
    "started_at" timestamp (3) with time zone,
    "sent_at" timestamp (3) with time zone,
    "safety_stop_from" timestamp (3) with time zone,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp (3) with time zone NOT NULL,
    "workspace_id" text NOT NULL,
    "topic_id" text,
    "approved_by_id" text,
    CONSTRAINT "broadcasts_workspace_id_id_key" UNIQUE("workspace_id","id"),
    CONSTRAINT "broadcasts_warmup_cap_check" CHECK ("broadcasts"."warmup_cap" > 0),
    CONSTRAINT "broadcasts_recipient_count_check" CHECK ("broadcasts"."recipient_count" >= 0)
  );
  CREATE TABLE "consents" (
    "id" text PRIMARY KEY NOT NULL,
    "email" text NOT NULL,
    "method" "consent_method" NOT NULL,
    "topic_keys" text[] NOT NULL,
    "ip_address" text,
    "user_agent" text,
    "page_url" text,
    "requested_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "emailed_at" timestamp (3) with time zone,
    "confirmed_at" timestamp (3) with time zone,
    "workspace_id" text NOT NULL,
    "contact_id" text
  );
  CREATE TABLE "contact_properties" (
    "id" text PRIMARY KEY NOT NULL,
    "name" text NOT NULL,
    "type" "contact_property_type" NOT NULL,
    "label" text NOT NULL,
    "options" text[] NOT NULL,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp (3) with time zone NOT NULL,
    "workspace_id" text NOT NULL
  );
  CREATE TABLE "contacts" (
    "id" text PRIMARY KEY NOT NULL,
    "email" text NOT NULL,
    "first_name" text,
    "last_name" text,
    "status" "contact_status" DEFAULT 'active' NOT NULL,
    "properties" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "source" text,
    "last_clicked_at" timestamp (3) with time zone,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp (3) with time zone NOT NULL,
    "workspace_id" text NOT NULL,
    CONSTRAINT "contacts_workspace_id_id_key" UNIQUE("workspace_id","id")
  );
  CREATE TABLE "disposable_domains" (
    "id" text PRIMARY KEY NOT NULL,
    "domain" text NOT NULL,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
  );
  CREATE TABLE "domains" (
    "id" text PRIMARY KEY NOT NULL,
    "name" text NOT NULL,
    "stream" "stream" NOT NULL,
    "identity_status" "verification_status" DEFAULT 'not_started' NOT NULL,
    "dkim_status" "verification_status" DEFAULT 'not_started' NOT NULL,
    "mail_from_domain" text,
    "mail_from_status" "verification_status" DEFAULT 'not_started' NOT NULL,
    "dns_records" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "last_checked_at" timestamp (3) with time zone,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp (3) with time zone NOT NULL,
    "workspace_id" text NOT NULL
  );
  CREATE TABLE "events" (
    "id" text PRIMARY KEY NOT NULL,
    "type" "event_type" NOT NULL,
    "stream" "stream" NOT NULL,
    "bounce_type" "bounce_type",
    "sub_type" text,
    "external_id" text NOT NULL,
    "payload" jsonb NOT NULL,
    "occurred_at" timestamp (3) with time zone NOT NULL,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "workspace_id" text NOT NULL,
    "message_id" text NOT NULL,
    "contact_id" text
  );
  CREATE TABLE "mail_host_checks" (
    "id" text PRIMARY KEY NOT NULL,
    "domain" text NOT NULL,
    "has_mail_host" boolean NOT NULL,
    "checked_at" timestamp (3) with time zone NOT NULL
  );
  CREATE TABLE "messages" (
    "id" text PRIMARY KEY NOT NULL,
    "stream" "stream" NOT NULL,
    "to" text NOT NULL,
    "to_name" text,
    "from" text NOT NULL,
    "reply_to" text,
    "subject" text NOT NULL,
    "html" text,
    "text" text,
    "template_key" text,
    "dedupe_key" text,
    "status" "message_status" DEFAULT 'queued' NOT NULL,
    "status_reason" text,
    "skip_reason" "skip_reason",
    "reject_reason" "reject_reason",
    "ses_message_id" text,
    "attempts" integer DEFAULT 0 NOT NULL,
    "sent_at" timestamp (3) with time zone,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp (3) with time zone NOT NULL,
    "workspace_id" text NOT NULL,
    "contact_id" text,
    "topic_id" text,
    "broadcast_id" text,
    CONSTRAINT "messages_workspace_id_id_key" UNIQUE("workspace_id","id"),
    CONSTRAINT "messages_attempts_check" CHECK ("messages"."attempts" >= 0)
  );
  CREATE TABLE "rate_alerts" (
    "id" text PRIMARY KEY NOT NULL,
    "stream" "stream" NOT NULL,
    "metric" "rate_metric" NOT NULL,
    "rate" double precision NOT NULL,
    "sends" integer NOT NULL,
    "opened_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "notified_at" timestamp (3) with time zone,
    "resolved_at" timestamp (3) with time zone,
    "workspace_id" text NOT NULL
  );
  CREATE TABLE "segments" (
    "id" text PRIMARY KEY NOT NULL,
    "name" text NOT NULL,
    "description" text,
    "filter" jsonb NOT NULL,
    "sort_field" "segment_sort_field",
    "sort_direction" "segment_sort_direction",
    "limit" integer,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp (3) with time zone NOT NULL,
    "workspace_id" text NOT NULL,
    CONSTRAINT "segments_limit_check" CHECK ("segments"."limit" > 0)
  );
  CREATE TABLE "ses_account_snapshots" (
    "id" text PRIMARY KEY NOT NULL,
    "stream" "stream" NOT NULL,
    "region" text NOT NULL,
    "sending_enabled" boolean NOT NULL,
    "production_access_enabled" boolean NOT NULL,
    "enforcement_status" "ses_enforcement_status" NOT NULL,
    "max24_hour_send" double precision NOT NULL,
    "max_send_rate" double precision NOT NULL,
    "sent_last24_hours" double precision NOT NULL,
    "checked_at" timestamp (3) with time zone DEFAULT now() NOT NULL
  );
  CREATE TABLE "sessions" (
    "id" text PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL,
    "token" text NOT NULL,
    "expires_at" timestamp (3) with time zone NOT NULL,
    "ip_address" text,
    "user_agent" text,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp (3) with time zone NOT NULL
  );
  CREATE TABLE "subscriptions" (
    "id" text PRIMARY KEY NOT NULL,
    "status" "subscription_status" NOT NULL,
    "source" "subscription_source" NOT NULL,
    "changed_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "workspace_id" text NOT NULL,
    "contact_id" text NOT NULL,
    "topic_id" text NOT NULL
  );
  CREATE TABLE "suppression_removals" (
    "id" text PRIMARY KEY NOT NULL,
    "email" text NOT NULL,
    "suppression_reason" "suppression_reason" NOT NULL,
    "suppressed_at" timestamp (3) with time zone NOT NULL,
    "note" text NOT NULL,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "workspace_id" text,
    "removed_by_id" text
  );
  CREATE TABLE "suppressions" (
    "id" text PRIMARY KEY NOT NULL,
    "email" text NOT NULL,
    "reason" "suppression_reason" NOT NULL,
    "note" text,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "workspace_id" text,
    "source_workspace_id" text,
    "event_id" text
  );
  CREATE TABLE "topics" (
    "id" text PRIMARY KEY NOT NULL,
    "key" text NOT NULL,
    "name" text NOT NULL,
    "description" text,
    "kind" "topic_kind" NOT NULL,
    "default_subscribed" boolean DEFAULT false NOT NULL,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp (3) with time zone NOT NULL,
    "deleted_at" timestamp (3) with time zone,
    "workspace_id" text NOT NULL,
    CONSTRAINT "topics_workspace_id_id_key" UNIQUE("workspace_id","id")
  );
  CREATE TABLE "two_factors" (
    "id" text PRIMARY KEY NOT NULL,
    "secret" text NOT NULL,
    "backup_codes" text NOT NULL,
    "user_id" text NOT NULL,
    "verified" boolean DEFAULT true,
    "failed_verification_count" integer DEFAULT 0,
    "locked_until" timestamp (3) with time zone
  );
  CREATE TABLE "users" (
    "id" text PRIMARY KEY NOT NULL,
    "name" text NOT NULL,
    "email" text NOT NULL,
    "email_verified" boolean DEFAULT false NOT NULL,
    "image" text,
    "two_factor_enabled" boolean DEFAULT false NOT NULL,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp (3) with time zone NOT NULL
  );
  CREATE TABLE "verifications" (
    "id" text PRIMARY KEY NOT NULL,
    "identifier" text NOT NULL,
    "value" text NOT NULL,
    "expires_at" timestamp (3) with time zone NOT NULL,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp (3) with time zone NOT NULL
  );
  CREATE TABLE "workspaces" (
    "id" text PRIMARY KEY NOT NULL,
    "name" text NOT NULL,
    "slug" text NOT NULL,
    "public_domain" text,
    "marketing_domain" text,
    "confirm_redirect_url" text,
    "transactional_from" text,
    "transactional_reply_to" text,
    "marketing_from" text,
    "marketing_reply_to" text,
    "icon" "bytea",
    "favicon" "bytea",
    "branding" jsonb,
    "token_secret" text DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') NOT NULL,
    "layout_key" text,
    "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp (3) with time zone NOT NULL
  );
  CREATE INDEX "accounts_user_id_idx" ON "accounts" USING btree ("user_id");
  CREATE UNIQUE INDEX "api_keys_key_hash_key" ON "api_keys" USING btree ("key_hash");
  CREATE INDEX "api_keys_workspace_id_idx" ON "api_keys" USING btree ("workspace_id");
  CREATE UNIQUE INDEX "blocks_action_kind_value_key" ON "blocks" USING btree ("action","kind","value");
  CREATE INDEX "blocks_created_at_idx" ON "blocks" USING btree ("created_at");
  CREATE INDEX "blocks_created_by_id_idx" ON "blocks" USING btree ("created_by_id");
  CREATE INDEX "broadcasts_workspace_id_status_created_at_idx" ON "broadcasts" USING btree ("workspace_id","status","created_at");
  CREATE INDEX "broadcasts_topic_id_idx" ON "broadcasts" USING btree ("topic_id");
  CREATE INDEX "broadcasts_approved_by_id_idx" ON "broadcasts" USING btree ("approved_by_id");
  CREATE INDEX "broadcasts_status_scheduled_at_idx" ON "broadcasts" USING btree ("status","scheduled_at");
  CREATE INDEX "consents_contact_id_requested_at_idx" ON "consents" USING btree ("contact_id","requested_at");
  CREATE INDEX "consents_workspace_id_email_idx" ON "consents" USING btree ("workspace_id","email");
  CREATE UNIQUE INDEX "contact_properties_workspace_id_name_key" ON "contact_properties" USING btree ("workspace_id","name");
  CREATE UNIQUE INDEX "contacts_workspace_id_email_key" ON "contacts" USING btree ("workspace_id","email");
  CREATE INDEX "contacts_email_idx" ON "contacts" USING btree ("email");
  CREATE INDEX "contacts_workspace_id_created_at_idx" ON "contacts" USING btree ("workspace_id","created_at");
  CREATE INDEX "contacts_workspace_id_status_created_at_idx" ON "contacts" USING btree ("workspace_id","status","created_at");
  CREATE UNIQUE INDEX "disposable_domains_domain_key" ON "disposable_domains" USING btree ("domain");
  CREATE UNIQUE INDEX "domains_workspace_id_name_stream_key" ON "domains" USING btree ("workspace_id","name","stream");
  CREATE UNIQUE INDEX "events_workspace_id_external_id_key" ON "events" USING btree ("workspace_id","external_id");
  CREATE INDEX "events_message_id_idx" ON "events" USING btree ("message_id");
  CREATE INDEX "events_contact_id_idx" ON "events" USING btree ("contact_id");
  CREATE UNIQUE INDEX "mail_host_checks_domain_key" ON "mail_host_checks" USING btree ("domain");
  CREATE UNIQUE INDEX "messages_ses_message_id_key" ON "messages" USING btree ("ses_message_id");
  CREATE UNIQUE INDEX "messages_workspace_id_dedupe_key_key" ON "messages" USING btree ("workspace_id","dedupe_key");
  CREATE INDEX "messages_workspace_id_created_at_idx" ON "messages" USING btree ("workspace_id","created_at");
  CREATE INDEX "messages_workspace_id_status_created_at_idx" ON "messages" USING btree ("workspace_id","status","created_at");
  CREATE INDEX "messages_workspace_id_stream_created_at_idx" ON "messages" USING btree ("workspace_id","stream","created_at");
  CREATE INDEX "messages_workspace_id_to_status_idx" ON "messages" USING btree ("workspace_id","to","status");
  CREATE INDEX "messages_contact_id_idx" ON "messages" USING btree ("contact_id");
  CREATE INDEX "messages_topic_id_idx" ON "messages" USING btree ("topic_id");
  CREATE INDEX "messages_broadcast_id_status_id_idx" ON "messages" USING btree ("broadcast_id","status","id");
  CREATE INDEX "messages_created_at_idx" ON "messages" USING btree ("created_at");
  CREATE INDEX "rate_alerts_workspace_id_stream_metric_resolved_at_idx" ON "rate_alerts" USING btree ("workspace_id","stream","metric","resolved_at");
  CREATE UNIQUE INDEX "rate_alerts_open_key" ON "rate_alerts" USING btree ("workspace_id","stream","metric") WHERE "rate_alerts"."resolved_at" is null;
  CREATE UNIQUE INDEX "segments_workspace_id_name_key" ON "segments" USING btree ("workspace_id","name");
  CREATE INDEX "ses_account_snapshots_stream_checked_at_idx" ON "ses_account_snapshots" USING btree ("stream","checked_at");
  CREATE UNIQUE INDEX "sessions_token_key" ON "sessions" USING btree ("token");
  CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");
  CREATE UNIQUE INDEX "subscriptions_contact_id_topic_id_key" ON "subscriptions" USING btree ("contact_id","topic_id");
  CREATE INDEX "subscriptions_topic_id_status_idx" ON "subscriptions" USING btree ("topic_id","status");
  CREATE INDEX "subscriptions_workspace_id_idx" ON "subscriptions" USING btree ("workspace_id");
  CREATE INDEX "suppression_removals_workspace_id_created_at_idx" ON "suppression_removals" USING btree ("workspace_id","created_at");
  CREATE INDEX "suppression_removals_removed_by_id_idx" ON "suppression_removals" USING btree ("removed_by_id");
  CREATE UNIQUE INDEX "suppressions_workspace_id_email_key" ON "suppressions" USING btree ("workspace_id","email");
  CREATE INDEX "suppressions_workspace_id_created_at_idx" ON "suppressions" USING btree ("workspace_id","created_at");
  CREATE INDEX "suppressions_event_id_idx" ON "suppressions" USING btree ("event_id");
  CREATE INDEX "suppressions_source_workspace_id_idx" ON "suppressions" USING btree ("source_workspace_id");
  CREATE INDEX "suppressions_email_idx" ON "suppressions" USING btree ("email");
  CREATE UNIQUE INDEX "suppressions_account_email_key" ON "suppressions" USING btree ("email") WHERE "suppressions"."workspace_id" is null;
  CREATE UNIQUE INDEX "topics_workspace_id_key_key" ON "topics" USING btree ("workspace_id","key");
  CREATE UNIQUE INDEX "two_factors_user_id_key" ON "two_factors" USING btree ("user_id");
  CREATE UNIQUE INDEX "users_email_key" ON "users" USING btree ("email");
  CREATE INDEX "verifications_identifier_idx" ON "verifications" USING btree ("identifier");
  CREATE UNIQUE INDEX "workspaces_slug_key" ON "workspaces" USING btree ("slug");
  CREATE UNIQUE INDEX "workspaces_public_domain_key" ON "workspaces" USING btree ("public_domain");
  CREATE UNIQUE INDEX "workspaces_marketing_domain_key" ON "workspaces" USING btree ("marketing_domain");
END IF;
END $migration$;
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_approved_by_id_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_topic_id_workspace_fk" FOREIGN KEY ("workspace_id","topic_id") REFERENCES "public"."topics"("workspace_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_contact_id_workspace_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "contact_properties" ADD CONSTRAINT "contact_properties_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "domains" ADD CONSTRAINT "domains_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_message_id_workspace_fk" FOREIGN KEY ("workspace_id","message_id") REFERENCES "public"."messages"("workspace_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_contact_id_workspace_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_broadcast_id_broadcasts_id_fk" FOREIGN KEY ("broadcast_id") REFERENCES "public"."broadcasts"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_contact_id_workspace_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_topic_id_workspace_fk" FOREIGN KEY ("workspace_id","topic_id") REFERENCES "public"."topics"("workspace_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_broadcast_id_workspace_fk" FOREIGN KEY ("workspace_id","broadcast_id") REFERENCES "public"."broadcasts"("workspace_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "rate_alerts" ADD CONSTRAINT "rate_alerts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "segments" ADD CONSTRAINT "segments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_contact_id_workspace_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_topic_id_workspace_fk" FOREIGN KEY ("workspace_id","topic_id") REFERENCES "public"."topics"("workspace_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "suppression_removals" ADD CONSTRAINT "suppression_removals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "suppression_removals" ADD CONSTRAINT "suppression_removals_removed_by_id_users_id_fk" FOREIGN KEY ("removed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_source_workspace_id_workspaces_id_fk" FOREIGN KEY ("source_workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "topics" ADD CONSTRAINT "topics_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "two_factors" ADD CONSTRAINT "two_factors_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
