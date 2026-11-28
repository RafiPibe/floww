// The one Supabase client of the web app. The URL and the publishable key are public by design; the
// session lives in localStorage (the supabase-js default) so a reload keeps the same anonymous player.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const supabaseConfigError: string | null =
  url && key
    ? null
    : 'Supabase is not configured: set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (copy .env.example to .env.local).';

function create(): SupabaseClient {
  const client = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true } });
  // Keep the realtime socket on the latest access token.
  client.auth.onAuthStateChange((event, session) => {
    if (session && (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN' || event === 'INITIAL_SESSION')) {
      void client.realtime.setAuth(session.access_token);
    }
  });
  return client;
}

/**
 * Importing this module never throws, so screens can render a message; any use of the client when the env
 * vars are missing throws the configuration error.
 */
export const supabase: SupabaseClient =
  supabaseConfigError === null
    ? create()
    : (new Proxy({} as SupabaseClient, {
        get() {
          throw new Error(supabaseConfigError ?? 'Supabase is not configured.');
        },
      }) as SupabaseClient);

let pending: Promise<string> | null = null;

/** The current user's id. Reuses the stored session, else signs in anonymously. */
export function ensureSignedIn(): Promise<string> {
  pending ??= (async () => {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (data.session) return data.session.user.id;
    const signIn = await supabase.auth.signInAnonymously();
    if (signIn.error) throw signIn.error;
    const user = signIn.data.user;
    if (!user) throw new Error('Anonymous sign-in returned no user.');
    return user.id;
  })().finally(() => {
    // Only concurrent calls share one sign-in; later calls read the stored session again.
    pending = null;
  });
  return pending;
}
