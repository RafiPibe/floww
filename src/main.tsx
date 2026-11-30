import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AppRoutes } from './App.tsx';
import './styles.css';

const root = createRoot(document.getElementById('root')!);

// __FLOWW_FIXTURES__ is false in every normal build, so this branch and the fixture module are dropped.
// A build made with FLOWW_FIXTURES=1 serves fixture tables at /__fixture for the layout checks.
if (__FLOWW_FIXTURES__ && location.pathname.startsWith('/__fixture')) {
  void import('./dev/fixture.tsx').then((m) => m.renderFixture(root));
} else {
  root.render(
    <StrictMode>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </StrictMode>,
  );
}
