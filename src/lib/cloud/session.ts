import { getSupabase } from "@/lib/supabase/client";

/** The signed-in user's id. Throws when signed out. */
export async function currentUserId(): Promise<string> {
  const { data } = await getSupabase().auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new Error("Sign in to continue.");
  return id;
}
