import { Route, Routes } from 'react-router-dom';
import { ConnectionBanner } from './screens/ConnectionBanner.tsx';
import { Home } from './screens/Home.tsx';
import { Room } from './screens/Room.tsx';
import { RotateNotice } from './screens/RotateNotice.tsx';

export function AppRoutes() {
  return (
    <>
      <ConnectionBanner />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/r/:code" element={<Room />} />
      </Routes>
      <RotateNotice />
    </>
  );
}
