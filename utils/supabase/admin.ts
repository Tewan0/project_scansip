import "server-only";
import { createClient } from "@supabase/supabase-js";
import { requireSupabaseServiceRoleEnv } from "@/lib/env";

export const createAdminClient = () => {
  const { url, serviceRoleKey } = requireSupabaseServiceRoleEnv();

  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
};
