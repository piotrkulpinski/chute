ALTER TABLE "ses_account_snapshots" ADD COLUMN "bounce_rate" double precision;--> statement-breakpoint
ALTER TABLE "ses_account_snapshots" ADD COLUMN "complaint_rate" double precision;--> statement-breakpoint
ALTER TABLE "ses_account_snapshots" ADD COLUMN "rates_measured_at" timestamp(3) with time zone;