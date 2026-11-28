import { Route, Routes, useParams } from 'react-router-dom';
import { colors, fonts } from './theme.ts';

function Home() {
  return (
    <main data-testid="home" style={{ padding: 32 }}>
      <h1 style={{ fontFamily: fonts.title, color: colors.parchment, fontWeight: 400 }}>Floww</h1>
    </main>
  );
}

function Lobby() {
  const { code } = useParams<{ code: string }>();
  return (
    <main data-testid="lobby" style={{ padding: 32 }}>
      <h1 style={{ fontFamily: fonts.title, color: colors.parchment, fontWeight: 400 }}>
        Room {code}
      </h1>
    </main>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/r/:code" element={<Lobby />} />
    </Routes>
  );
}
