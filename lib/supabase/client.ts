"use client";

import { createBrowserClient } from "@supabase/ssr";
import { supabaseAnonKey, supabaseUrl } from "./env";

/** Supabase client for Client Components. Acts as the signed-in user (RLS applies). */
export function createClient() {
  return createBrowserClient(supabaseUrl, supabaseAnonKey);
}
