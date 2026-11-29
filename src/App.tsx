import { Route, Routes } from 'react-router-dom';
import { Home } from './screens/Home.tsx';
import { Room } from './screens/Room.tsx';

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/r/:code" element={<Room />} />
    </Routes>
  );
}
