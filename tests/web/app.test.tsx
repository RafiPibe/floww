import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../src/App.tsx';
import { typeColor, typeLabel } from '../../src/theme.ts';

describe('App routes', () => {
  afterEach(cleanup);

  it('renders Home at /', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('home')).toBeInTheDocument();
  });

  it('renders the room page at /r/ABCDE with the room code', async () => {
    render(
      <MemoryRouter initialEntries={['/r/ABCDE']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    // With no Supabase configured here the membership lookup cannot run, so the page says so for that code.
    expect(await screen.findByTestId(/^room-(join|unreachable)$/)).toHaveTextContent('ABCDE');
  });
});

describe('theme', () => {
  it('maps card types to colors', () => {
    expect(typeColor('rule')).toBe('#A86B10');
    expect(typeColor('action')).toBe('#2F4F7F');
    expect(typeColor('keeper')).toBe('#3F6B3A');
    expect(typeColor('creeper')).toBe('#3B2347');
    expect(typeColor('goal')).toBe('#B8321F');
    expect(typeColor('basic')).toBe('#2B1D14');
  });
  it('labels card types', () => {
    expect(typeLabel('rule')).toBe('New Rule');
    expect(typeLabel('basic')).toBe('Basic Rules');
    expect(typeLabel('keeper')).toBe('Keeper');
  });
});
