/**
 * Smoke test for the demo harness: renders the real <App /> against the fixture
 * API (aliased via vitest.demo.config.ts) and checks each redesigned tab mounts
 * without crashing. Not part of the app's test suite — run with:
 *   npx vitest run --config vitest.demo.config.ts
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { App } from '../src/App';
import { ToastProvider } from '../src/components/Toast';
import { ConfirmProvider } from '../src/components/ConfirmDialog';
import { ThemeProvider } from '../src/components/ThemeToggle';
import { whatsNewStorageKey } from '../src/lib/releases';
import { markOnboardingTourSeen } from '../src/lib/onboarding';
import { DEMO_USER } from '../src/demo/mockApi';

afterEach(() => cleanup());

function renderApp() {
  window.history.replaceState({}, '', '/');
  localStorage.clear();
  localStorage.setItem(whatsNewStorageKey(DEMO_USER.username), 'true');
  markOnboardingTourSeen(DEMO_USER.username);
  return render(
    <ThemeProvider>
      <ToastProvider>
        <ConfirmProvider>
          <App />
        </ConfirmProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
}

async function renderAndReachClassView() {
  renderApp();
  await screen.findByText('Schulalltag', { selector: 'span' });
  await waitFor(() => expect(screen.getAllByText('Lena Berger').length).toBeGreaterThan(0), { timeout: 10_000 });
}

describe('demo harness (fixture API)', () => {
  it('logs in via getMe and shows the streamlined Schulalltag class view', async () => {
    await renderAndReachClassView();
    expect(screen.getByText('Auffällig')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/Anna Hofer/).length).toBeGreaterThan(0));
    expect(screen.getByText(/Positiv/)).toBeInTheDocument();
  });

  it('hides the Einstufung and WebUntis tabs from the navigation', async () => {
    await renderAndReachClassView();
    expect(screen.queryByTitle('Einstufung')).toBeNull();
    expect(screen.queryByTitle('WebUntis')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Einstufung' })).toBeNull();
  });

  it('switches to the Schulstatistik tab (heatmap renders)', async () => {
    await renderAndReachClassView();
    await userEvent.click(screen.getByTitle('Schulstatistik'));
    await screen.findByText(/Hotspots/i, {}, { timeout: 10_000 });
  });

  it('opens the Lernwerkstatt view with the active time-outs', async () => {
    await renderAndReachClassView();
    await userEvent.click(screen.getByTitle('Lernwerkstatt (LW)'));
    await screen.findByText(/Aktuell im Raum:/, {}, { timeout: 10_000 });
    await screen.findByText(/Anna Hofer/, {}, { timeout: 10_000 });
  });
});
