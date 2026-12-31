-- Keep migration lock waits bounded on the live database.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
SET LOCAL statement_timeout = '30s';--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "public"."order_channel" AS ENUM('dine_in', 'takeaway');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "channel" "order_channel" DEFAULT 'dine_in' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "queue_label" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "orders_store_channel_created_at_idx" ON "orders" USING btree ("store_id","channel","created_at");
