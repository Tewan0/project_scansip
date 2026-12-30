-- Keep migration lock waits bounded on the live database.
-- Apply this additive migration on Supabase before deploying transferRef support.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
SET LOCAL statement_timeout = '30s';--> statement-breakpoint
ALTER TABLE "bill_payments" ADD COLUMN IF NOT EXISTS "transfer_ref" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bill_payments_store_transfer_ref_unique"
  ON "bill_payments" USING btree ("store_id", "transfer_ref")
  WHERE "bill_payments"."transfer_ref" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "staff_user_id_unique"
  ON "staff" USING btree ("user_id")
  WHERE "staff"."user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "staff_store_email_unique"
  ON "staff" USING btree ("store_id", lower(trim("email")));
