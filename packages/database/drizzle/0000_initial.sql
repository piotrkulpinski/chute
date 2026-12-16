-- The old and new names can coexist. An empty second schema would hide existing data.
DO $guard$
BEGIN
  IF to_regclass('public."Workspace"') IS NOT NULL THEN
    RAISE EXCEPTION 'Convert the existing Chute database before applying Drizzle migrations';
  END IF;
END $guard$;
--> statement-breakpoint
CREATE TYPE "public"."block_action" AS ENUM('block', 'allow');
--> statement-breakpoint
CREATE TYPE "public"."block_kind" AS ENUM('address', 'domain');
--> statement-breakpoint
CREATE TYPE "public"."bounce_type" AS ENUM('permanent', 'transient', 'undetermined');
--> statement-breakpoint
CREATE TYPE "public"."broadcast_status" AS ENUM('draft', 'awaiting_approval', 'approved', 'scheduled', 'sending', 'paused', 'sent', 'cancelled');
--> statement-breakpoint
CREATE TYPE "public"."consent_method" AS ENUM('double_opt_in', 'import', 'api');
--> statement-breakpoint
CREATE TYPE "public"."contact_property_type" AS ENUM('string', 'number', 'boolean', 'date', 'enum');
--> statement-breakpoint
CREATE TYPE "public"."contact_status" AS ENUM('pending', 'active', 'unsubscribed', 'bounced', 'complained');
--> statement-breakpoint
CREATE TYPE "public"."event_type" AS ENUM('delivery', 'bounce', 'complaint', 'click');
--> statement-breakpoint
CREATE TYPE "public"."message_status" AS ENUM('queued', 'sent', 'delivered', 'bounced', 'complained', 'failed', 'skipped');
--> statement-breakpoint
CREATE TYPE "public"."rate_metric" AS ENUM('bounce', 'complaint');
--> statement-breakpoint
CREATE TYPE "public"."reject_reason" AS ENUM('invalid_format', 'no_mail_host', 'disposable', 'blocked');
--> statement-breakpoint
CREATE TYPE "public"."segment_sort_direction" AS ENUM('asc', 'desc');
--> statement-breakpoint
CREATE TYPE "public"."segment_sort_field" AS ENUM('signedUpAt', 'lastClickedAt');
--> statement-breakpoint
CREATE TYPE "public"."ses_enforcement_status" AS ENUM('healthy', 'probation', 'shutdown', 'unknown');
--> statement-breakpoint
CREATE TYPE "public"."skip_reason" AS ENUM('suppressed', 'unsubscribed');
--> statement-breakpoint
CREATE TYPE "public"."stream" AS ENUM('transactional', 'marketing');
--> statement-breakpoint
CREATE TYPE "public"."subscription_source" AS ENUM('api', 'person', 'complaint', 'confirmation', 'one_click', 'preferences');
--> statement-breakpoint
CREATE TYPE "public"."subscription_status" AS ENUM('subscribed', 'unsubscribed');
--> statement-breakpoint
CREATE TYPE "public"."suppression_reason" AS ENUM('bounce', 'complaint', 'manual');
--> statement-breakpoint
CREATE TYPE "public"."topic_kind" AS ENUM('marketing', 'notification');
--> statement-breakpoint
CREATE TYPE "public"."verification_status" AS ENUM('not_started', 'pending', 'success', 'failed', 'temporary_failure');
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "blocks" (
  "id" text PRIMARY KEY NOT NULL,
  "action" "block_action" DEFAULT 'block' NOT NULL,
  "kind" "block_kind" NOT NULL,
  "value" text NOT NULL,
  "note" text,
  "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
  "created_by_id" text
);
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "disposable_domains" (
  "id" text PRIMARY KEY NOT NULL,
  "domain" text NOT NULL,
  "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "mail_host_checks" (
  "id" text PRIMARY KEY NOT NULL,
  "domain" text NOT NULL,
  "has_mail_host" boolean NOT NULL,
  "checked_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "two_factors" (
  "id" text PRIMARY KEY NOT NULL,
  "secret" text NOT NULL,
  "backup_codes" text NOT NULL,
  "user_id" text NOT NULL,
  "verified" boolean DEFAULT true,
  "failed_verification_count" integer DEFAULT 0,
  "locked_until" timestamp (3) with time zone
);
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "verifications" (
  "id" text PRIMARY KEY NOT NULL,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expires_at" timestamp (3) with time zone NOT NULL,
  "created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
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
--> statement-breakpoint
CREATE INDEX "accounts_user_id_idx" ON "accounts" USING btree ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "api_keys_key_hash_key" ON "api_keys" USING btree ("key_hash");
--> statement-breakpoint
CREATE INDEX "api_keys_workspace_id_idx" ON "api_keys" USING btree ("workspace_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "blocks_action_kind_value_key" ON "blocks" USING btree ("action","kind","value");
--> statement-breakpoint
CREATE INDEX "blocks_created_at_idx" ON "blocks" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX "blocks_created_by_id_idx" ON "blocks" USING btree ("created_by_id");
--> statement-breakpoint
CREATE INDEX "broadcasts_workspace_id_status_created_at_idx" ON "broadcasts" USING btree ("workspace_id","status","created_at");
--> statement-breakpoint
CREATE INDEX "broadcasts_topic_id_idx" ON "broadcasts" USING btree ("topic_id");
--> statement-breakpoint
CREATE INDEX "broadcasts_approved_by_id_idx" ON "broadcasts" USING btree ("approved_by_id");
--> statement-breakpoint
CREATE INDEX "broadcasts_status_scheduled_at_idx" ON "broadcasts" USING btree ("status","scheduled_at");
--> statement-breakpoint
CREATE INDEX "consents_contact_id_requested_at_idx" ON "consents" USING btree ("contact_id","requested_at");
--> statement-breakpoint
CREATE INDEX "consents_workspace_id_email_idx" ON "consents" USING btree ("workspace_id","email");
--> statement-breakpoint
CREATE UNIQUE INDEX "contact_properties_workspace_id_name_key" ON "contact_properties" USING btree ("workspace_id","name");
--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_workspace_id_email_key" ON "contacts" USING btree ("workspace_id","email");
--> statement-breakpoint
CREATE INDEX "contacts_email_idx" ON "contacts" USING btree ("email");
--> statement-breakpoint
CREATE INDEX "contacts_workspace_id_created_at_idx" ON "contacts" USING btree ("workspace_id","created_at");
--> statement-breakpoint
CREATE INDEX "contacts_workspace_id_status_created_at_idx" ON "contacts" USING btree ("workspace_id","status","created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "disposable_domains_domain_key" ON "disposable_domains" USING btree ("domain");
--> statement-breakpoint
CREATE UNIQUE INDEX "domains_workspace_id_name_stream_key" ON "domains" USING btree ("workspace_id","name","stream");
--> statement-breakpoint
CREATE UNIQUE INDEX "events_workspace_id_external_id_key" ON "events" USING btree ("workspace_id","external_id");
--> statement-breakpoint
CREATE INDEX "events_message_id_idx" ON "events" USING btree ("message_id");
--> statement-breakpoint
CREATE INDEX "events_contact_id_idx" ON "events" USING btree ("contact_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "mail_host_checks_domain_key" ON "mail_host_checks" USING btree ("domain");
--> statement-breakpoint
CREATE UNIQUE INDEX "messages_ses_message_id_key" ON "messages" USING btree ("ses_message_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "messages_workspace_id_dedupe_key_key" ON "messages" USING btree ("workspace_id","dedupe_key");
--> statement-breakpoint
CREATE INDEX "messages_workspace_id_created_at_idx" ON "messages" USING btree ("workspace_id","created_at");
--> statement-breakpoint
CREATE INDEX "messages_workspace_id_status_created_at_idx" ON "messages" USING btree ("workspace_id","status","created_at");
--> statement-breakpoint
CREATE INDEX "messages_workspace_id_stream_created_at_idx" ON "messages" USING btree ("workspace_id","stream","created_at");
--> statement-breakpoint
CREATE INDEX "messages_workspace_id_to_status_idx" ON "messages" USING btree ("workspace_id","to","status");
--> statement-breakpoint
CREATE INDEX "messages_contact_id_idx" ON "messages" USING btree ("contact_id");
--> statement-breakpoint
CREATE INDEX "messages_topic_id_idx" ON "messages" USING btree ("topic_id");
--> statement-breakpoint
CREATE INDEX "messages_broadcast_id_status_id_idx" ON "messages" USING btree ("broadcast_id","status","id");
--> statement-breakpoint
CREATE INDEX "messages_created_at_idx" ON "messages" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX "rate_alerts_workspace_id_stream_metric_resolved_at_idx" ON "rate_alerts" USING btree ("workspace_id","stream","metric","resolved_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "rate_alerts_open_key" ON "rate_alerts" USING btree ("workspace_id","stream","metric") WHERE "rate_alerts"."resolved_at" is null;
--> statement-breakpoint
CREATE UNIQUE INDEX "segments_workspace_id_name_key" ON "segments" USING btree ("workspace_id","name");
--> statement-breakpoint
CREATE INDEX "ses_account_snapshots_stream_checked_at_idx" ON "ses_account_snapshots" USING btree ("stream","checked_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_key" ON "sessions" USING btree ("token");
--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_contact_id_topic_id_key" ON "subscriptions" USING btree ("contact_id","topic_id");
--> statement-breakpoint
CREATE INDEX "subscriptions_topic_id_status_idx" ON "subscriptions" USING btree ("topic_id","status");
--> statement-breakpoint
CREATE INDEX "subscriptions_workspace_id_idx" ON "subscriptions" USING btree ("workspace_id");
--> statement-breakpoint
CREATE INDEX "suppression_removals_workspace_id_created_at_idx" ON "suppression_removals" USING btree ("workspace_id","created_at");
--> statement-breakpoint
CREATE INDEX "suppression_removals_removed_by_id_idx" ON "suppression_removals" USING btree ("removed_by_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "suppressions_workspace_id_email_key" ON "suppressions" USING btree ("workspace_id","email");
--> statement-breakpoint
CREATE INDEX "suppressions_workspace_id_created_at_idx" ON "suppressions" USING btree ("workspace_id","created_at");
--> statement-breakpoint
CREATE INDEX "suppressions_event_id_idx" ON "suppressions" USING btree ("event_id");
--> statement-breakpoint
CREATE INDEX "suppressions_source_workspace_id_idx" ON "suppressions" USING btree ("source_workspace_id");
--> statement-breakpoint
CREATE INDEX "suppressions_email_idx" ON "suppressions" USING btree ("email");
--> statement-breakpoint
CREATE UNIQUE INDEX "suppressions_account_email_key" ON "suppressions" USING btree ("email") WHERE "suppressions"."workspace_id" is null;
--> statement-breakpoint
CREATE UNIQUE INDEX "topics_workspace_id_key_key" ON "topics" USING btree ("workspace_id","key");
--> statement-breakpoint
CREATE UNIQUE INDEX "two_factors_user_id_key" ON "two_factors" USING btree ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_key" ON "users" USING btree ("email");
--> statement-breakpoint
CREATE INDEX "verifications_identifier_idx" ON "verifications" USING btree ("identifier");
--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_slug_key" ON "workspaces" USING btree ("slug");
--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_public_domain_key" ON "workspaces" USING btree ("public_domain");
--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_marketing_domain_key" ON "workspaces" USING btree ("marketing_domain");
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
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_approved_by_id_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_topic_id_workspace_fk" FOREIGN KEY ("workspace_id","topic_id") REFERENCES "public"."topics"("workspace_id","id") ON DELETE set null ("topic_id") ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_contact_id_workspace_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE set null ("contact_id") ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "contact_properties" ADD CONSTRAINT "contact_properties_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "domains" ADD CONSTRAINT "domains_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_message_id_workspace_fk" FOREIGN KEY ("workspace_id","message_id") REFERENCES "public"."messages"("workspace_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_contact_id_workspace_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE set null ("contact_id") ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_contact_id_workspace_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE set null ("contact_id") ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_topic_id_workspace_fk" FOREIGN KEY ("workspace_id","topic_id") REFERENCES "public"."topics"("workspace_id","id") ON DELETE set null ("topic_id") ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_broadcast_id_workspace_fk" FOREIGN KEY ("workspace_id","broadcast_id") REFERENCES "public"."broadcasts"("workspace_id","id") ON DELETE set null ("broadcast_id") ON UPDATE no action;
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
