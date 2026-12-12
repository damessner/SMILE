// Demo entry point. Renders the real <App /> against the fixture API.
//
//   /demo.html                 -> desktop layout
//   /demo.html?device=mobile   -> 390x844 phone frame (media queries inside the
//                                 iframe respond to the iframe viewport, so the
//                                 mobile bottom nav really shows)
import React from 'react';
import ReactDOM from 'react-dom/client';

import { App } from '../App';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { ToastProvider } from '../components/Toast';
import { ConfirmProvider } from '../components/ConfirmDialog';
import { ThemeProvider, applyStoredTheme } from '../components/ThemeToggle';
import { whatsNewStorageKey } from '../lib/releases';
import { registerVitePreloadErrorHandler } from '../lib/vitePreloadError';

import '../index.css';

applyStoredTheme();
registerVitePreloadErrorHandler();
try {
  localStorage.setItem(whatsNewStorageKey('med'), 'true');
} catch {
  // private mode: the WhatsNew dialog may pop once, harmless in a demo
}

const params = new URLSearchParams(window.location.search);

function DemoRoot() {
  if (params.get('device') === 'mobile' && !params.get('embedded')) {
    return (
      <div className="min-h-[100dvh] flex flex-col items-center gap-3 py-6 bg-surface-lowest">
        <p className="text-sm text-on-surface-variant">
          Phone frame 390×844 — narrow the real window below 768px is not needed; the iframe has its
          own viewport.
        </p>
        <iframe
          title="SMILE mobile demo"
          src="/demo.html?device=mobile&embedded=1"
          style={{
            width: 390,
            height: 844,
            border: '1px solid var(--color-hairline-strong)',
            borderRadius: 28,
            background: 'var(--color-surface-0)',
          }}
        />
      </div>
    );
  }
  return (
    <React.StrictMode>
      <ThemeProvider>
        <ToastProvider>
          <ConfirmProvider>
            <ErrorBoundary>
              <App />
            </ErrorBoundary>
          </ConfirmProvider>
        </ToastProvider>
      </ThemeProvider>
    </React.StrictMode>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(<DemoRoot />);
