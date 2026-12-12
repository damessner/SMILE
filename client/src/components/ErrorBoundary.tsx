import { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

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
        <div className="min-h-screen bg-surface-0 text-on-surface flex flex-col items-center justify-center p-6 text-center">
          <div className="max-w-md bg-surface-1 border border-hairline rounded-3xl p-8 shadow-lg space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-rose-500/20 text-rose-400 flex items-center justify-center mx-auto border border-rose-500/30">
              <AlertTriangle className="w-7 h-7" />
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
                <pre className="mt-2 text-2xs bg-surface-0 p-3 rounded-lg text-rose-300 font-mono text-left overflow-auto max-h-36 border border-hairline">
                  {this.state.error.message || String(this.state.error)}
                </pre>
              </details>
            )}
            <div className="pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-on-accent font-bold text-sm transition flex items-center justify-center gap-2"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                <span>Seite neu laden</span>
              </button>
              <button
                type="button"
                onClick={this.handleReset}
                className="w-full py-2 rounded-xl bg-surface-2 hover:bg-surface-bright text-on-surface-variant font-bold text-sm transition"
              >
                Sitzung zurücksetzen (Abmelden & Neu laden)
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
