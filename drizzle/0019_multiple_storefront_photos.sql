-- Keep migration lock waits bounded on the live database.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
SET LOCAL statement_timeout = '30s';--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN IF NOT EXISTS "storefront_photo_paths" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
UPDATE "stores" SET "storefront_photo_paths" = ARRAY["storefront_photo_path"] WHERE "storefront_photo_path" IS NOT NULL AND cardinality("storefront_photo_paths") = 0;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.stores'::regclass AND conname = 'stores_storefront_photo_paths_check') THEN
    ALTER TABLE "stores" ADD CONSTRAINT "stores_storefront_photo_paths_check" CHECK (cardinality("storefront_photo_paths") <= 5);
  END IF;
END $$;
