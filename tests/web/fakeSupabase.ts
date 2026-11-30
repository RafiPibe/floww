// A small stand-in for the supabase client module (src/lib/supabase.ts). It records queries, RPC calls,
// channels and function calls, and lets a test emit realtime events, system messages and subscribe statuses.
//
// Channels follow realtime-js 2.119.2: channel(topic) returns any channel the socket still holds for that
// topic, including one that is leaving; subscribe() only joins a closed channel (otherwise it ignores the
// call and its status callback); removeChannel() marks the channel leaving and resolves only once the
// server confirms, which a test triggers with confirmRemovals(). Only then is the channel torn down and
// dropped from the socket.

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
  /** True once removeChannel was called for it. */
  removed = false;
  /** True once the removal was confirmed and the channel torn down. */
  tornDown = false;
  state: 'closed' | 'joined' | 'leaving' = 'closed';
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
    if (this.state !== 'closed') return this;
    this.state = 'joined';
    this.statusCb = cb ?? null;
    return this;
  }

  teardown(): void {
    this.tornDown = true;
    this.state = 'closed';
    this.handlers = [];
    this.statusCb = null;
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

  /**
   * Sends a 'system' message, as the server does once postgres_changes are ready:
   * `{ extension: 'postgres_changes', status: 'ok', message: 'Subscribed to PostgreSQL', channel }`.
   */
  emitSystem(payload: Record<string, unknown> = {}): void {
    const message = { extension: 'postgres_changes', status: 'ok', message: 'Subscribed to PostgreSQL', channel: this.name, ...payload };
    for (const h of this.handlers) {
      if (h.type === 'system') h.cb(message);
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
  /** When set for a table, its queries answer with this error and no data. */
  errors: Record<string, unknown> = {};
  /** Every channel ever created, in order. */
  channels: FakeChannel[] = [];
  /** The channels the socket still holds (joined or leaving), as RealtimeClient.channels. */
  socketChannels: FakeChannel[] = [];
  /** Removals waiting for the server to confirm the unsubscribe. */
  pendingRemovals: Array<() => void> = [];
  /** When set, every query waits for it before answering. */
  gate: Promise<void> | null = null;
  rpcCalls: Array<[string, unknown]> = [];
  setAuthCalls: string[] = [];
  invoke: (name: string, opts: { body: unknown }) => Promise<InvokeResult> = async () => ({
    data: { ok: true, data: null },
    error: null,
  });
  /** What ensureSignedIn does; a test can make it wait or fail. */
  signIn: () => Promise<string> = async () => this.userId;

  reset(): void {
    // Settle any unsubscribe still waiting, so no caller waits on it forever.
    this.confirmRemovals();
    this.userId = 'user-me';
    this.queries = [];
    this.results = {};
    this.errors = {};
    this.channels = [];
    this.socketChannels = [];
    this.pendingRemovals = [];
    this.gate = null;
    this.rpcCalls = [];
    this.setAuthCalls = [];
    this.invoke = async () => ({ data: { ok: true, data: null }, error: null });
    this.signIn = async () => this.userId;
  }

  /** Confirms every pending unsubscribe: those channels are torn down and leave the socket. */
  confirmRemovals(): void {
    const pending = this.pendingRemovals;
    this.pendingRemovals = [];
    for (const done of pending) done();
  }

  /** Holds every query until the returned release function is called. */
  holdQueries(): () => void {
    let release = () => {};
    this.gate = new Promise<void>((r) => {
      release = () => {
        this.gate = null;
        r();
      };
    });
    return release;
  }

  queriesFor(table: string): QueryCall[] {
    return this.queries.filter((q) => q.table === table);
  }

  readonly client = {
    from: (table: string) => {
      const call: QueryCall = { table, ops: [] };
      this.queries.push(call);
      const gate = this.gate ?? Promise.resolve();
      const result = () =>
        gate.then(() =>
          this.errors[table] ? { data: null, error: this.errors[table] } : { data: this.results[table] ?? null, error: null },
        );
      const builder: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'is', 'neq', 'order', 'limit', 'in']) {
        builder[m] = (...args: unknown[]) => {
          call.ops.push([m, ...args]);
          return builder;
        };
      }
      builder.maybeSingle = () => {
        call.ops.push(['maybeSingle']);
        return gate.then(() => {
          const d = this.results[table];
          return { data: Array.isArray(d) ? (d[0] ?? null) : (d ?? null), error: null };
        });
      };
      builder.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => result().then(ok, bad);
      return builder;
    },
    channel: (name: string, opts?: unknown) => {
      const existing = this.socketChannels.find((c) => c.name === name);
      if (existing) return existing;
      const ch = new FakeChannel(name, opts);
      this.channels.push(ch);
      this.socketChannels.push(ch);
      return ch;
    },
    removeChannel: (ch: FakeChannel) => {
      ch.removed = true;
      ch.state = 'leaving';
      return new Promise<string>((resolve) => {
        this.pendingRemovals.push(() => {
          ch.teardown();
          this.socketChannels = this.socketChannels.filter((c) => c !== ch);
          resolve('ok');
        });
      });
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
  ensureSignedIn: () => fake.signIn(),
};

/** Lets pending promise callbacks run. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}
