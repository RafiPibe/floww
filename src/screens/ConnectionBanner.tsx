// The one connection banner for the whole app. It shows while the server cannot be reached ("offline"), or
// with a calmer sentence once it has been unreachable for more than 15 s ("asleep"). Retry runs the lookup
// that failed, or reloads the view when there is nothing to re-run.
import { useEffect } from 'react';
import { healthText, retry, useHealth, watchBrowserConnection } from '../lib/health.ts';
import './screens.css';

export function ConnectionBanner() {
  const status = useHealth();
  useEffect(() => watchBrowserConnection(), []);
  const text = healthText(status);
  if (!text) return null;
  return (
    <div className="fl-banner" role="alert" data-health={status}>
      <span>{text}</span>
      <button type="button" className="fl-btn fl-banner__retry" onClick={() => retry()}>
        Retry
      </button>
    </div>
  );
}
