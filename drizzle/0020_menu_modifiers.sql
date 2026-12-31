-- Keep migration lock waits bounded on the live database.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
SET LOCAL statement_timeout = '30s';--> statement-breakpoint
ALTER TABLE "menu_items" ADD COLUMN IF NOT EXISTS "option_groups" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "selected_options" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.menu_items'::regclass AND conname = 'menu_items_option_groups_check') THEN
    ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_option_groups_check" CHECK (jsonb_typeof("option_groups") = 'array');
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.order_items'::regclass AND conname = 'order_items_selected_options_check') THEN
    ALTER TABLE "order_items" ADD CONSTRAINT "order_items_selected_options_check" CHECK (jsonb_typeof("selected_options") = 'array');
  END IF;
END $$;
