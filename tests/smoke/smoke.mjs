// End-to-end smoke test for the Floww backend. Run with: npm run smoke
// Needs Node 20+ and network access to the Supabase project. Config comes from FLOWW_URL and
// FLOWW_ANON_KEY; both default to the public values in docs/backend.md.
import { createClient } from '@supabase/supabase-js';

const URL_ = process.env.FLOWW_URL || 'https://qwkosdxnppljktjxxpfl.supabase.co';
const KEY = process.env.FLOWW_ANON_KEY || 'sb_publishable_W2vGXzb33zrbITWtevgaQw_RRhh1Vil';

const results = [];
const users = [];
const channels = [];
let roomId = null;

function pass(step, detail = '') {
  results.push(true);
  console.log(`PASS ${step}${detail ? ': ' + detail : ''}`);
}
class MustPass extends Error {}
function fail(step, detail = '') {
  console.log(`FAIL ${step}${detail ? ': ' + detail : ''}`);
  throw new MustPass(step);
}
function check(cond, step, detail = '') {
  if (cond) pass(step, detail);
  else fail(step, detail);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Realtime needs a WebSocket. Node 22+ has one built in; on Node 20 try the optional 'ws' package.
async function realtimeOptions() {
  if (typeof globalThis.WebSocket === 'function') return {};
  try {
    const ws = await import('ws');
    return { realtime: { transport: ws.default ?? ws.WebSocket } };
  } catch {
    console.log('NOTE no global WebSocket and no "ws" package; realtime steps may fail. Use Node 22+ or npm i -D ws.');
    return {};
  }
}

async function makeUser(label, extra) {
  const client = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false }, ...extra });
  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data?.user) throw new Error(`sign-in failed for ${label}: ${error?.message ?? 'no user'}`);
  const u = { label, client, id: data.user.id };
  users.push(u);
  return u;
}

// Calls a function and returns { status, ok, data, error } from the JSON envelope, for 2xx and non-2xx alike.
async function call(user, fn, body) {
  const { data, error } = await user.client.functions.invoke(fn, { body });
  if (!error) return { status: 200, ...(data ?? {}) };
  const res = error.context;
  if (res && typeof res.json === 'function') {
    let env = null;
    try { env = await res.json(); } catch { /* not JSON */ }
    return { status: res.status, ok: false, error: env?.error ?? `http-${res.status}`, raw: env };
  }
  return { status: 0, ok: false, error: `transport: ${error.message}` };
}

async function select(user, table, cols = '*', filter) {
  let q = user.client.from(table).select(cols);
  if (filter) q = filter(q);
  const { data, error } = await q;
  if (error) throw new Error(`select ${table} as ${user.label}: ${error.message}`);
  return data;
}

// True when the user gets no rows, either by RLS filtering or by a missing grant (Postgres 42501).
async function cannotRead(user, table) {
  const { data, error } = await user.client.from(table).select('*');
  if (error) return error.code === '42501';
  return data.length === 0;
}

function describe(r) {
  return r.ok ? 'ok' : `${r.status} ${r.error}`;
}

async function myView(user) {
  const rows = await select(user, 'player_views');
  return rows[0] ?? null;
}

async function waitFor(fn, ms, step) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(400);
  }
}

// Makes a legal move for the player whose turn it is, based on their own view. Returns { r, what }.
async function takeTurnMove(mover, version) {
  const pv = await myView(mover);
  const v = pv.view;
  const attempts = [];
  if (v.myPrompts?.length) {
    const p = v.myPrompts[0];
    attempts.push({ type: 'answer', promptId: p.id, choice: p.options.slice(0, Math.max(p.min, 0)) });
  }
  if (v.turn.plays < (v.turn.playLimit === 'all' ? Infinity : v.turn.playLimit) && v.hand.length > 0) {
    attempts.push({ type: 'play', card: v.hand[0] });
  }
  attempts.push({ type: 'end-turn' });
  let last = null;
  for (const move of attempts) {
    const r = await call(mover, 'play-move', { roomId, expectedVersion: version, move });
    console.log(`  info ${mover.label} tried ${move.type}${move.card ? ' ' + move.card : ''}: ${describe(r)}`);
    if (r.ok) return { r, what: move.type };
    last = r;
    if (r.error === 'stale-version') break;
  }
  return { r: last, what: 'none' };
}

async function run() {
  const rt = await realtimeOptions();
  console.log(`Floww smoke test against ${URL_}`);

  // 1. Sign in and create a room.
  const A = await makeUser('A', rt);
  const B = await makeUser('B');
  const C = await makeUser('C');
  const D = await makeUser('D');
  pass('1a sign in four anonymous users');

  let r = await call(A, 'create-room', { name: 'Ana' });
  check(r.ok && r.data?.roomId && r.data?.code && r.data.seat === 0, '1b A create-room', describe(r));
  roomId = r.data.roomId;
  const code = r.data.code;
  r = await call(B, 'join-room', { code, name: 'Ben' });
  check(r.ok && r.data.seat === 1, '1c B join-room', describe(r) + (r.ok ? ` seat ${r.data.seat}` : ''));
  r = await call(C, 'join-room', { code, name: 'Cy' });
  check(r.ok && r.data.seat === 2, '1d C join-room', describe(r) + (r.ok ? ` seat ${r.data.seat}` : ''));

  r = await call(D, 'join-room', { code, name: 'ana' });
  check(!r.ok && r.status === 400 && r.error === 'name-taken', '1e duplicate name gives 400 name-taken', describe(r));

  r = await call(D, 'play-move', { roomId: 'not-a-uuid', expectedVersion: 1, move: { type: 'end-turn' } });
  check(!r.ok && r.status === 400 && (r.error === 'not-found' || r.error === 'not-a-member'),
    '1f malformed roomId rejected', describe(r));

  // 2. Non-member isolation.
  r = await call(D, 'play-move', { roomId, expectedVersion: 1, move: { type: 'end-turn' } });
  check(!r.ok && r.error === 'not-a-member', '2a non-member play-move gives not-a-member', describe(r));
  check((await select(D, 'rooms')).length === 0, '2b D reads 0 rooms');
  check((await select(D, 'player_views')).length === 0, '2c D reads 0 player_views');

  const hb = await A.client.rpc('heartbeat', { p_room: roomId });
  check(!hb.error, '2d heartbeat RPC works for a member', hb.error?.message ?? '');

  // 3. Start game.
  r = await call(B, 'start-game', { roomId });
  check(!r.ok && r.error === 'not-host', '3a B start-game gives not-host', describe(r));
  r = await call(A, 'start-game', { roomId });
  check(r.ok && r.data.gameId, '3b A start-game', describe(r) + (r.ok ? ` version ${r.data.version}` : ''));
  let version = r.data.version;

  // 4. Views.
  const trio = [A, B, C];
  const views = {};
  for (const u of trio) {
    const rows = await select(u, 'player_views');
    check(rows.length === 1 && rows[0].user_id === u.id, `4a ${u.label} reads exactly its own player_views row`, `${rows.length} row(s)`);
    views[u.label] = rows[0];
  }
  check(await cannotRead(A, 'games'), '4b A cannot read games (no rows or permission denied)');
  const strView = x => JSON.stringify(views[x.label].view);
  let leak2 = false;
  for (const x of trio) for (const y of trio) {
    if (x === y) continue;
    for (const id of views[y.label].view.hand) {
      // Allow ids that are public in x's view only via discard or inPlay (not possible at start).
      if (strView(x).includes(JSON.stringify(id))) leak2 = true;
    }
  }
  check(!leak2, '4d other hands\' ids do not appear anywhere in a view');

  // 5. Turn player moves.
  const byId = Object.fromEntries(users.map(u => [u.id, u]));
  const turnPlayer = () => byId[views[A.label].view.turn.player];
  let mover = turnPlayer();
  check(!!mover && trio.includes(mover), '5a turn player identified', mover ? mover.label : 'unknown');
  const old = version;
  const mv = await takeTurnMove(mover, version);
  check(mv.r?.ok, '5b turn player move accepted', mv.what);
  check(mv.r.data.version === old + 1, '5c version went up by 1', `${old} -> ${mv.r.data.version}`);
  version = mv.r.data.version;
  r = await call(mover, 'play-move', { roomId, expectedVersion: old, move: { type: 'end-turn' } });
  check(!r.ok && r.status === 409 && r.error === 'stale-version', '5d old version gives 409 stale-version', describe(r));

  // 6. Log.
  const logA = await select(A, 'game_log');
  check(logA.length > 0, '6a game_log has rows for A', `${logA.length} row(s)`);
  check((await select(D, 'game_log')).length === 0, '6b D sees no game_log rows');

  // 7. Timeout.
  r = await call(A, 'claim-timeout', { roomId });
  check(!r.ok && r.error === 'too-early', '7 claim-timeout gives too-early', describe(r));

  // 8. C leaves.
  r = await call(C, 'leave-room', { roomId });
  check(r.ok, '8a C leave-room', describe(r));
  for (const u of [A, B]) {
    const ok = await waitFor(async () => {
      const pv = await myView(u);
      const c = pv?.view.players.find(p => p.id === C.id);
      return c?.removed ? pv : null;
    }, 5000);
    check(!!ok, `8b ${u.label} view shows C removed`);
    if (ok) version = Math.max(version, ok.version);
  }

  // 9. Realtime.
  const seenFiltered = [];
  const seenAll = [];
  // Give Realtime the user's token so the RLS check on each change runs as A, not as anon.
  const { data: sess } = await A.client.auth.getSession();
  await A.client.realtime.setAuth(sess.session?.access_token);
  const systemNotes = [];
  const subscribe = (name, filter, sink) => new Promise((resolve, reject) => {
    const ch = A.client.channel(name).on('postgres_changes',
      { event: '*', schema: 'public', table: 'player_views', ...(filter ? { filter } : {}) },
      p => sink.push(p))
      .on('system', {}, m => systemNotes.push(`${name}: ${m?.status ?? ''} ${m?.message ?? ''}`.trim()));
    channels.push(ch);
    const t = setTimeout(() => reject(new Error(`realtime subscribe timeout for ${name}`)), 10000);
    ch.subscribe((status, err) => {
      if (status === 'SUBSCRIBED') { clearTimeout(t); resolve(); }
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { clearTimeout(t); reject(new Error(`realtime ${status} ${err?.message ?? ''}`)); }
    });
  });
  try {
    await subscribe('smoke-own', `user_id=eq.${A.id}`, seenFiltered);
    await subscribe('smoke-all', null, seenAll);
  } catch (e) {
    fail('9a realtime subscribe', e.message);
  }
  pass('9a realtime subscribed (filtered and unfiltered)');
  // The server finishes registering postgres_changes a moment after SUBSCRIBED.
  await sleep(3000);
  for (const n of systemNotes) console.log(`  info realtime system ${n}`);

  // Current state: refresh version and turn player from A's view, then move.
  const cur = await myView(A);
  version = cur.version;
  views[A.label] = cur;
  mover = byId[cur.view.turn.player];
  check(!!mover && (mover === A || mover === B), '9b current turn player is a remaining member', mover ? mover.label : 'unknown');
  const mv2 = await takeTurnMove(mover, version);
  check(mv2.r?.ok, '9c move for realtime accepted', mv2.what);

  const gotOwn = await waitFor(async () => seenFiltered.some(p => p.eventType === 'UPDATE' || p.eventType === 'INSERT') || null, 10000);
  if (!gotOwn) for (const n of systemNotes) console.log(`  info realtime system ${n}`);
  check(!!gotOwn, '9d A receives a player_views change on its own row within 10 s', `${seenFiltered.length} event(s)`);
  await sleep(5000);
  const foreign = seenAll.filter(p => (p.new?.user_id ?? p.old?.user_id) !== A.id);
  check(seenAll.length > 0 && foreign.length === 0, '9e unfiltered subscription shows only A\'s rows',
    `${seenAll.length} event(s), ${foreign.length} foreign`);
}

async function cleanup() {
  for (const ch of channels) { try { await ch.unsubscribe(); } catch { /* ignore */ } }
  if (roomId) {
    for (const u of users) { try { await call(u, 'leave-room', { roomId }); } catch { /* ignore */ } }
  }
  for (const u of users) { try { await u.client.removeAllChannels(); } catch { /* ignore */ } }
}

let code = 0;
try {
  await run();
  console.log(`\nSUMMARY all ${results.length} checks passed`);
} catch (e) {
  code = 1;
  if (e instanceof MustPass) console.log(`\nSUMMARY stopped at failed step "${e.message}" after ${results.length} passing check(s)`);
  else console.log(`\nSUMMARY error: ${e?.message ?? e}\nCheck network access to ${URL_} and that anonymous sign-ins are enabled.`);
}
await cleanup();
process.exit(code);
