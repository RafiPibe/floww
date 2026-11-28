import { expect, test } from 'vitest';
import {
  CODE_ALPHABET, CODE_LENGTH, CONNECTED_MS, GONE_MS, NAME_MAX, normaliseName, sameName,
} from '../../supabase/functions/_shared/server/codes.ts';

test('normaliseName trims and bounds', () => {
  expect(normaliseName('  Ana ')).toBe('Ana');
  expect(normaliseName('')).toBeNull();
  expect(normaliseName('   ')).toBeNull();
  expect(normaliseName('x'.repeat(20))).toBe('x'.repeat(20));
  expect(normaliseName('x'.repeat(21))).toBeNull();
  expect(normaliseName(42)).toBeNull();
  expect(normaliseName(undefined)).toBeNull();
});

test('normaliseName rejects control characters anywhere, even ones trim would remove', () => {
  for (const c of ['\u0000', '\u0007', '\u001b', '\u001f', '\u007f', '\t', '\n', '\r']) {
    expect(normaliseName(`A${c}na`)).toBeNull();
    expect(normaliseName(`Ana${c}`)).toBeNull();
    expect(normaliseName(`${c}Ana`)).toBeNull();
  }
  expect(normaliseName('Ana Bo')).toBe('Ana Bo');
  expect(normaliseName('Zoë')).toBe('Zoë');
});

test('code alphabet has no I or O and 24 letters', () => {
  expect(CODE_ALPHABET).toHaveLength(24);
  expect(CODE_ALPHABET).not.toMatch(/[IO]/);
  expect(CODE_ALPHABET).toBe('ABCDEFGHJKLMNPQRSTUVWXYZ');
});

test('constants', () => {
  expect(CODE_LENGTH).toBe(5);
  expect(CONNECTED_MS).toBe(45000);
  expect(GONE_MS).toBe(600000);
  expect(NAME_MAX).toBe(20);
});

test('sameName ignores case', () => {
  expect(sameName('Ana', 'ANA')).toBe(true);
  expect(sameName('Ana', 'Anb')).toBe(false);
});
