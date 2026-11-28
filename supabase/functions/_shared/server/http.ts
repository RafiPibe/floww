// Deno glue for the Edge Functions: CORS, method check, user from the bearer token, JSON body, Deps, and
// the handler result as a Response. The platform JWT check is off (verify_jwt = false in config.toml,
// because it does not accept the new API keys), so this module is where auth is enforced.
import { createClient } from 'npm:@supabase/supabase-js@2';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import type { RngState } from '../rules/index.ts';
import { CODE_ALPHABET } from './codes.ts';
import {
  BAD_REQUEST, CORS_HEADERS, METHOD_NOT_ALLOWED, SERVER_ERROR, UNAUTHORIZED, bearerToken, randomLetters, replyFor,
} from './httpCore.ts';
import type { Reply } from './httpCore.ts';
import { PostgresStore } from './postgresStore.ts';
import type { Deps, HandlerResult } from './types.ts';

let admin: SupabaseClient | null = null;

/** The admin client, built on first use so a missing environment variable becomes a 500, not a boot crash. */
function adminClient(): SupabaseClient {
  if (admin === null) {
    const url = Deno.env.get('SUPABASE_URL');
    const keys = Deno.env.get('SUPABASE_SECRET_KEYS');
    if (!url || !keys) throw new Error('SUPABASE_URL or SUPABASE_SECRET_KEYS is not set');
    const secret = (JSON.parse(keys) as Record<string, string>)['default'];
    if (!secret) throw new Error('SUPABASE_SECRET_KEYS has no default key');
    admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return admin;
}

function respond(r: Reply): Response {
  const headers = { ...CORS_HEADERS, 'Content-Type': 'application/json' };
  return new Response(JSON.stringify(r.body), { status: r.status, headers });
}

const randomBytes = (count: number): Uint8Array => crypto.getRandomValues(new Uint8Array(count));

function seed(): RngState {
  const w = crypto.getRandomValues(new Uint32Array(4));
  return [w[0]!, w[1]!, w[2]!, w[3]!];
}

/**
 * The user id for a valid user access token (anonymous users included), else null. Auth answers a bad,
 * expired or revoked token with a 4xx; anything else (network, 5xx) is thrown and becomes a 500, so an
 * Auth outage is not reported to clients as a sign-in problem.
 */
async function userFor(client: SupabaseClient, token: string): Promise<string | null> {
  const { data, error } = await client.auth.getUser(token);
  if (error) {
    const status = (error as { status?: number }).status;
    if (status !== undefined && status >= 400 && status < 500) return null;
    throw error;
  }
  return data.user ? data.user.id : null;
}

export function serve<B>(
  handler: (d: Deps, user: string, body: B) => Promise<HandlerResult<unknown>>,
): void {
  Deno.serve(async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
    if (req.method !== 'POST') return respond(METHOD_NOT_ALLOWED);
    try {
      const token = bearerToken(req.headers.get('Authorization'));
      if (token === null) return respond(UNAUTHORIZED);
      const client = adminClient();
      const user = await userFor(client, token);
      if (user === null) return respond(UNAUTHORIZED);

      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return respond(BAD_REQUEST);
      }

      const d: Deps = {
        store: new PostgresStore(client),
        now: Date.now(),
        random: {
          seed,
          uuid: () => crypto.randomUUID(),
          letters: (n: number) => randomLetters(n, CODE_ALPHABET, randomBytes),
        },
      };
      return respond(replyFor(await handler(d, user, body as B)));
    } catch (e) {
      console.error(e);
      return respond(SERVER_ERROR);
    }
  });
}
