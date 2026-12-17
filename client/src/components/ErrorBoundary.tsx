import { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from './ui/Button';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught SMILE Error:', error, errorInfo);
  }

  private handleReset = async () => {
    // The session cookie is httpOnly, so it can only be cleared by the server.
    // Actually call the logout endpoint before reloading; the previous label
    // promised a logout that never happened.
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    } catch {
      // Reload anyway; the server unreachable case cannot do better.
    }
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <main className="min-h-screen bg-surface-0 text-on-surface flex flex-col items-center justify-center p-6 text-center">
          <div className="max-w-md bg-surface-1 border border-hairline rounded-3xl p-8 shadow-lg space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-critical/15 text-critical flex items-center justify-center mx-auto border border-critical/30">
              <AlertTriangle className="w-7 h-7" aria-hidden="true" />
            </div>
            <h1 className="text-xl font-bold text-on-surface">Anwendungsfehler aufgetreten</h1>
            <p className="text-sm text-on-surface-muted">
              Es ist ein unerwarteter Fehler aufgetreten. Bitte laden Sie die Seite neu – Ihre
              gespeicherten Daten bleiben erhalten.
            </p>
            {this.state.error && (
              <details className="text-left rounded-xl border border-hairline bg-surface-0/70 px-3 py-2">
                <summary className="cursor-pointer text-sm font-medium text-on-surface-muted hover:text-on-surface select-none">
                  Technische Details
                </summary>
                {/* biome-ignore lint/a11y/useSemanticElements: Scrollable preformatted error region uses <pre> to preserve stack trace whitespace. */}
                <pre
                  role="region"
                  // biome-ignore lint/a11y/noNoninteractiveTabindex: Scrollable error output must be keyboard focusable (WCAG 2.1.1).
                  tabIndex={0}
                  aria-label="Fehlerdetails"
                  className="mt-2 text-2xs bg-surface-0 p-3 rounded-lg text-critical font-mono text-left overflow-auto max-h-36 border border-hairline focus-ring"
                >
                  {this.state.error.message || String(this.state.error)}
                </pre>
              </details>
            )}
            <div className="pt-2 flex flex-col gap-2">
              <Button variant="primary" onClick={() => window.location.reload()} className="w-full">
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                <span>Seite neu laden</span>
              </Button>
              <Button variant="secondary" onClick={this.handleReset} className="w-full">
                Sitzung zurücksetzen (Abmelden & Neu laden)
              </Button>
            </div>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}
