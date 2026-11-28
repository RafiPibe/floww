// A small stand-in for the supabase client module (src/lib/supabase.ts). It records queries, RPC calls,
// channels and function calls, and lets a test emit realtime events and subscribe statuses.

type Row = Record<string, unknown>;
type Handler = { type: string; filter: Record<string, string>; cb: (payload: unknown) => void };

export interface QueryCall {
  table: string;
  ops: Array<[string, ...unknown[]]>;
}

export class FakeChannel {
  readonly name: string;
  readonly opts: unknown;
  handlers: Handler[] = [];
  statusCb: ((status: string) => void) | null = null;
  tracked: unknown[] = [];
  removed = false;
  presence: Record<string, Array<Record<string, unknown>>> = {};

  constructor(name: string, opts: unknown) {
    this.name = name;
    this.opts = opts;
  }

  on(type: string, filter: Record<string, string>, cb: (payload: unknown) => void): this {
    this.handlers.push({ type, filter, cb });
    return this;
  }

  subscribe(cb?: (status: string) => void): this {
    this.statusCb = cb ?? null;
    return this;
  }

  track(payload: unknown): Promise<string> {
    this.tracked.push(payload);
    return Promise.resolve('ok');
  }

  untrack(): Promise<string> {
    return Promise.resolve('ok');
  }

  presenceState(): Record<string, Array<Record<string, unknown>>> {
    return this.presence;
  }

  /** Sends a postgres_changes payload to every handler for this table. */
  emitChange(table: string, payload: { eventType: string; new?: Row; old?: Row }): void {
    for (const h of this.handlers) {
      if (h.type !== 'postgres_changes' || h.filter.table !== table) continue;
      if (h.filter.event !== '*' && h.filter.event !== payload.eventType) continue;
      h.cb({ schema: 'public', table, new: {}, old: {}, ...payload });
    }
  }

  emitPresenceSync(state: Record<string, Array<Record<string, unknown>>>): void {
    this.presence = state;
    for (const h of this.handlers) {
      if (h.type === 'presence' && h.filter.event === 'sync') h.cb({});
    }
  }

  setStatus(status: string): void {
    this.statusCb?.(status);
  }
}

export interface InvokeResult {
  data: unknown;
  error: unknown;
  response?: Response;
}

class Fake {
  userId = 'user-me';
  queries: QueryCall[] = [];
  results: Record<string, unknown> = {};
  channels: FakeChannel[] = [];
  rpcCalls: Array<[string, unknown]> = [];
  setAuthCalls: string[] = [];
  invoke: (name: string, opts: { body: unknown }) => Promise<InvokeResult> = async () => ({
    data: { ok: true, data: null },
    error: null,
  });

  reset(): void {
    this.userId = 'user-me';
    this.queries = [];
    this.results = {};
    this.channels = [];
    this.rpcCalls = [];
    this.setAuthCalls = [];
    this.invoke = async () => ({ data: { ok: true, data: null }, error: null });
  }

  queriesFor(table: string): QueryCall[] {
    return this.queries.filter((q) => q.table === table);
  }

  readonly client = {
    from: (table: string) => {
      const call: QueryCall = { table, ops: [] };
      this.queries.push(call);
      const result = () => Promise.resolve({ data: this.results[table] ?? null, error: null });
      const builder: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'is', 'neq', 'order', 'limit', 'in']) {
        builder[m] = (...args: unknown[]) => {
          call.ops.push([m, ...args]);
          return builder;
        };
      }
      builder.maybeSingle = () => {
        call.ops.push(['maybeSingle']);
        const d = this.results[table];
        return Promise.resolve({ data: Array.isArray(d) ? (d[0] ?? null) : (d ?? null), error: null });
      };
      builder.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => result().then(ok, bad);
      return builder;
    },
    channel: (name: string, opts?: unknown) => {
      const ch = new FakeChannel(name, opts);
      this.channels.push(ch);
      return ch;
    },
    removeChannel: (ch: FakeChannel) => {
      ch.removed = true;
      return Promise.resolve('ok');
    },
    rpc: (fn: string, args: unknown) => {
      this.rpcCalls.push([fn, args]);
      return Promise.resolve({ data: null, error: null });
    },
    functions: {
      invoke: (name: string, opts: { body: unknown }) => this.invoke(name, opts),
    },
    auth: {
      getSession: async () => ({
        data: { session: { access_token: 'token-1', user: { id: this.userId } } },
        error: null,
      }),
    },
    realtime: {
      setAuth: (token: string) => {
        this.setAuthCalls.push(token);
        return Promise.resolve();
      },
    },
  };
}

export const fake = new Fake();

/** The module shape of src/lib/supabase.ts. */
export const fakeModule = {
  supabase: fake.client,
  ensureSignedIn: async () => fake.userId,
};

/** Lets pending promise callbacks run. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}
