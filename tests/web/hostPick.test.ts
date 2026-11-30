import { describe, expect, it } from 'vitest';
import { CONNECTED_MS, canStart, pickStarter, type SeatInfo } from '../../src/lib/hostPick.ts';

const NOW = 1_000_000;

function p(userId: string, seat: number, ageMs = 0, left = false): SeatInfo {
  return { userId, seat, lastSeen: NOW - ageMs, left };
}

describe('pickStarter', () => {
  it('is the host while the host is connected', () => {
    const players = [p('a', 0), p('b', 1), p('c', 2)];
    expect(pickStarter(players, 'a', NOW)).toBe('a');
  });

  it('keeps the host at exactly 45 seconds, drops the host after that', () => {
    const at = [p('a', 0, CONNECTED_MS), p('b', 1)];
    expect(pickStarter(at, 'a', NOW)).toBe('a');
    const over = [p('a', 0, CONNECTED_MS + 1), p('b', 1)];
    expect(pickStarter(over, 'a', NOW)).toBe('b');
  });

  it('picks the next connected seat after the host, wrapping', () => {
    const players = [p('a', 0), p('b', 1, 60_000), p('c', 2), p('d', 3)];
    // The host d is gone; wrap to a.
    expect(pickStarter([p('a', 0), p('b', 1), p('c', 2), p('d', 3, 90_000)], 'd', NOW)).toBe('a');
    // The host a is gone; b is not connected, so c.
    expect(pickStarter([p('a', 0, 90_000), ...players.slice(1)], 'a', NOW)).toBe('c');
  });

  it('falls back to the next seat when nobody else is connected', () => {
    const players = [p('a', 0, 90_000), p('b', 1, 90_000), p('c', 2, 80_000)];
    expect(pickStarter(players, 'a', NOW)).toBe('b');
  });

  it('skips players who left', () => {
    const players = [p('a', 0, 90_000), p('b', 1, 0, true), p('c', 2)];
    expect(pickStarter(players, 'a', NOW)).toBe('c');
  });

  it('treats a host whose row has left or is missing as absent', () => {
    expect(pickStarter([p('a', 0, 0, true), p('b', 1), p('c', 2)], 'a', NOW)).toBe('b');
    expect(pickStarter([p('b', 1), p('c', 2)], 'a', NOW)).toBe('b');
  });

  it('is null with nobody to pick', () => {
    expect(pickStarter([], 'a', NOW)).toBeNull();
    expect(pickStarter([p('a', 0, 0, true)], 'a', NOW)).toBeNull();
  });

  it('sorts by seat, not by array order', () => {
    const players = [p('c', 2), p('b', 1), p('a', 0, 90_000)];
    expect(pickStarter(players, 'a', NOW)).toBe('b');
  });
});

describe('canStart', () => {
  it('is true for the host and for the pick when the host is idle', () => {
    const players = [p('a', 0, 90_000), p('b', 1), p('c', 2)];
    expect(canStart(players, 'a', 'a', NOW)).toBe(true);
    expect(canStart(players, 'a', 'b', NOW)).toBe(true);
    expect(canStart(players, 'a', 'c', NOW)).toBe(false);
  });

  it('is false for everyone but the host while the host is connected', () => {
    const players = [p('a', 0), p('b', 1)];
    expect(canStart(players, 'a', 'b', NOW)).toBe(false);
  });

  it('is false for a user who is not in the room or has no id', () => {
    expect(canStart([p('a', 0)], 'a', 'x', NOW)).toBe(false);
    expect(canStart([p('a', 0)], 'a', null, NOW)).toBe(false);
  });
});
