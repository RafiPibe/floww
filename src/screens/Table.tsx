// A placeholder for the game table. Task 6 replaces it with the real one.
import { useSession } from '../state/session.ts';
import './screens.css';

export function Table() {
  const code = useSession((s) => s.room?.code ?? '');
  return (
    <main className="fl-page" data-testid="table">
      <h1 className="fl-title">Room {code}</h1>
      <p className="fl-center">The game is under way.</p>
    </main>
  );
}
