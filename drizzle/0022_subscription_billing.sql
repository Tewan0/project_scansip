-- Keep migration lock waits bounded on the live database.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
SET LOCAL statement_timeout = '30s';--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "public"."subscription_request_status" AS ENUM('pending', 'approved', 'rejected', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "subscription_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_plan" "store_plan" NOT NULL,
	"months" integer NOT NULL,
	"amount_cents" integer NOT NULL,
	"provider" text DEFAULT 'manual_promptpay' NOT NULL,
	"provider_ref" text,
	"slip_path" text,
	"transfer_ref" text,
	"transferred_at" timestamp with time zone,
	"note" text,
	"status" "subscription_request_status" DEFAULT 'pending' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"applied_starts_at" timestamp with time zone,
	"applied_ends_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "subscription_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.subscription_requests'::regclass AND conname = 'subscription_requests_store_id_stores_id_fk') THEN
    ALTER TABLE "subscription_requests" ADD CONSTRAINT "subscription_requests_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subscription_requests_store_created_at_idx" ON "subscription_requests" USING btree ("store_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subscription_requests_status_created_at_idx" ON "subscription_requests" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "subscription_requests_one_pending_per_store_unique" ON "subscription_requests" USING btree ("store_id") WHERE ("status" = 'pending');--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.subscription_requests'::regclass AND conname = 'subscription_requests_plan_check') THEN
    ALTER TABLE "subscription_requests" ADD CONSTRAINT "subscription_requests_plan_check" CHECK ("subscription_requests"."requested_plan" in ('starter', 'pro'));
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.subscription_requests'::regclass AND conname = 'subscription_requests_months_check') THEN
    ALTER TABLE "subscription_requests" ADD CONSTRAINT "subscription_requests_months_check" CHECK ("subscription_requests"."months" in (1, 3, 12));
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.subscription_requests'::regclass AND conname = 'subscription_requests_amount_cents_check') THEN
    ALTER TABLE "subscription_requests" ADD CONSTRAINT "subscription_requests_amount_cents_check" CHECK ("subscription_requests"."amount_cents" > 0);
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.subscription_requests'::regclass AND conname = 'subscription_requests_provider_check') THEN
    ALTER TABLE "subscription_requests" ADD CONSTRAINT "subscription_requests_provider_check" CHECK ("subscription_requests"."provider" in ('manual_promptpay', 'stripe', 'omise'));
  END IF;
END $$;--> statement-breakpoint
REVOKE ALL ON TABLE public.subscription_requests FROM PUBLIC, anon, authenticated;--> statement-breakpoint
ALTER TABLE "stores" ALTER COLUMN "max_tables" SET DEFAULT 5;--> statement-breakpoint
ALTER TABLE "stores" ALTER COLUMN "daily_ai_limit" SET DEFAULT 0;--> statement-breakpoint
UPDATE "stores" SET "max_tables" = 5, "daily_ai_limit" = 0 WHERE "plan" = 'free' AND "max_tables" = 15 AND "daily_ai_limit" = 100;--> statement-breakpoint
DO $$ BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('billing-slips', 'billing-slips', false, 4194304, ARRAY['image/jpeg','image/png','image/webp','image/gif'])
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;
