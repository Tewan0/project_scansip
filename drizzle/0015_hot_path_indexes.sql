-- Keep migration lock waits bounded on the live database.
-- Additive hot-path indexes for customer QR token lookup and store polling/reporting queries.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
SET LOCAL statement_timeout = '30s';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "orders_store_created_at_idx" ON "orders" USING btree ("store_id", "created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "orders_store_status_idx" ON "orders" USING btree ("store_id", "status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "orders_store_session_token_idx" ON "orders" USING btree ("store_id", "session_token") WHERE "orders"."session_token" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tables_current_qr_token_idx" ON "tables" USING btree ("current_qr_token") WHERE "tables"."current_qr_token" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tables_current_session_token_idx" ON "tables" USING btree ("current_session_token") WHERE "tables"."current_session_token" is not null;
