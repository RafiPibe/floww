import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

  it('opens How to play from Home and gives the focus back when it closes', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    const user = userEvent.setup();
    const button = screen.getByRole('button', { name: 'How to play' });
    await user.click(button);
    const dialog = screen.getByRole('dialog', { name: 'How to play' });
    expect(within(dialog).getByRole('progressbar', { name: 'Guide progress' })).toHaveAttribute('aria-valuenow', '1');
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveFocus();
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
