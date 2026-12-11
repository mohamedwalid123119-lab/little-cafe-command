/**
 * Application authentication boundary.
 *
 * UI and application routes should depend on this module instead of calling
 * Supabase Auth directly. The current adapter is Supabase Auth; a future
 * provider can replace this implementation without changing route components.
 *
 * Keep provider-specific token verification in the server integration layer.
 */
import { supabase } from "@/integrations/supabase/client";

type SupabaseAuth = typeof supabase.auth;

export const authService = {
  signUp: (...args: Parameters<SupabaseAuth["signUp"]>) =>
    supabase.auth.signUp(...args),

  signInWithPassword: (...args: Parameters<SupabaseAuth["signInWithPassword"]>) =>
    supabase.auth.signInWithPassword(...args),

  signInWithOAuth: (...args: Parameters<SupabaseAuth["signInWithOAuth"]>) =>
    supabase.auth.signInWithOAuth(...args),

  signOut: (...args: Parameters<SupabaseAuth["signOut"]>) =>
    supabase.auth.signOut(...args),

  getUser: (...args: Parameters<SupabaseAuth["getUser"]>) =>
    supabase.auth.getUser(...args),

  getSession: (...args: Parameters<SupabaseAuth["getSession"]>) =>
    supabase.auth.getSession(...args),

  onAuthStateChange: (...args: Parameters<SupabaseAuth["onAuthStateChange"]>) =>
    supabase.auth.onAuthStateChange(...args),

  updateUser: (...args: Parameters<SupabaseAuth["updateUser"]>) =>
    supabase.auth.updateUser(...args),

  resetPasswordForEmail: (
    ...args: Parameters<SupabaseAuth["resetPasswordForEmail"]>
  ) => supabase.auth.resetPasswordForEmail(...args),
};
