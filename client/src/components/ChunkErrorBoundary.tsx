import { Component, type ErrorInfo, Fragment, type ReactNode } from 'react';
import { CloudOff, RefreshCw } from 'lucide-react';
import { ChunkRetryContext } from '../lib/lazyWithRetry';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';
import { EmptyState } from './ui/EmptyState';

export interface ChunkErrorBoundaryProps {
  children: ReactNode;
  variant: 'panel' | 'modal';
  /** When any key changes, a caught error automatically clears (e.g. tab or class switch). */
  resetKeys?: readonly unknown[];
  /** Called when closing the `modal` variant recovery dialog. */
  onClose?: () => void;
  /** Optional semantic heading level for the `panel` variant (defaults to h2). */
  headingLevel?: 1 | 2 | 3;
  /** Optional localized title override. */
  title?: string;
  /** Optional localized description override. */
  description?: string;
  /** Optional reload handler override (defaults to `window.location.reload()`). */
  onReload?: () => void;
}

interface ChunkErrorBoundaryState {
  hasError: boolean;
  retryKey: number;
}

let boundaryIdCounter = 0;

function areResetKeysEqual(prevKeys?: readonly unknown[], nextKeys?: readonly unknown[]): boolean {
  if (prevKeys === nextKeys) return true;
  if (!prevKeys || !nextKeys || prevKeys.length !== nextKeys.length) return false;
  for (let i = 0; i < prevKeys.length; i += 1) {
    if (!Object.is(prevKeys[i], nextKeys[i])) {
      return false;
    }
  }
  return true;
}

/**
 * Scoped error boundary for lazy-loaded views (`panel`) and modals/sheets (`modal`).
 * Keeps the application shell, navigation, and offlineOutbox intact while offering
 * localized German recovery actions.
 */
export class ChunkErrorBoundary extends Component<
  ChunkErrorBoundaryProps,
  ChunkErrorBoundaryState
> {
  private readonly titleId: string;
  private readonly descriptionId: string;

  public state: ChunkErrorBoundaryState = {
    hasError: false,
    retryKey: 0,
  };

  constructor(props: ChunkErrorBoundaryProps) {
    super(props);
    boundaryIdCounter += 1;
    this.titleId = `chunk-error-title-${boundaryIdCounter}`;
    this.descriptionId = `chunk-error-desc-${boundaryIdCounter}`;
  }

  public static getDerivedStateFromError(): Partial<ChunkErrorBoundaryState> {
    return { hasError: true };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Lazy view load error:', error, errorInfo);
  }

  public componentDidUpdate(prevProps: ChunkErrorBoundaryProps) {
    if (this.state.hasError && !areResetKeysEqual(prevProps.resetKeys, this.props.resetKeys)) {
      this.setState((prev) => ({
        hasError: false,
        retryKey: prev.retryKey + 1,
      }));
    }
  }

  private handleRetry = () => {
    this.setState((prev) => ({
      hasError: false,
      retryKey: prev.retryKey + 1,
    }));
  };

  private handleReload = () => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    window.location.reload();
  };

  private handleClose = () => {
    this.setState((prev) => ({
      hasError: false,
      retryKey: prev.retryKey + 1,
    }));
    this.props.onClose?.();
  };

  public render() {
    if (!this.state.hasError) {
      return (
        <ChunkRetryContext.Provider value={this.state.retryKey}>
          <Fragment key={this.state.retryKey}>{this.props.children}</Fragment>
        </ChunkRetryContext.Provider>
      );
    }

    const icon = (
      <span className="flex h-full w-full items-center justify-center rounded-2xl bg-rose-500/15 border border-rose-500/30 text-critical">
        <CloudOff className="h-6 w-6" aria-hidden="true" />
      </span>
    );

    if (this.props.variant === 'modal') {
      const title = this.props.title ?? 'Dialog konnte nicht geladen werden';
      const description =
        this.props.description ??
        'Die Verbindung wurde kurz unterbrochen. Ihre gespeicherten Einträge im Schulalltag bleiben erhalten.';

      return (
        <Dialog
          role="alertdialog"
          labelledBy={this.titleId}
          describedBy={this.descriptionId}
          onClose={this.handleClose}
          panelClassName="surface-1 border border-hairline rounded-2xl p-6 sm:p-8 max-w-md w-full shadow-xl animate-modal-in text-center"
        >
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl">
            {icon}
          </div>
          <h2 id={this.titleId} className="text-lg font-bold text-on-surface">
            {title}
          </h2>
          <p id={this.descriptionId} className="mt-2 text-sm text-on-surface-muted">
            {description}
          </p>
          <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Button variant="primary" onClick={this.handleRetry} className="w-full sm:w-auto px-5">
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Erneut versuchen</span>
            </Button>
            <Button
              variant="secondary"
              onClick={this.handleClose}
              className="w-full sm:w-auto px-5"
            >
              Schließen
            </Button>
          </div>
        </Dialog>
      );
    }

    const title = this.props.title ?? 'Ansicht konnte nicht geladen werden';
    const description =
      this.props.description ??
      'Die Verbindung wurde kurz unterbrochen. Ihre gespeicherten Einträge im Schulalltag bleiben erhalten.';

    return (
      <div className="py-8 sm:py-12 px-2">
        <EmptyState
          headingLevel={this.props.headingLevel ?? 2}
          className="mx-auto max-w-lg border border-hairline shadow-lg py-10 sm:py-12 px-6 sm:px-8"
          icon={icon}
          title={title}
          description={description}
          action={
            <div className="mt-2 flex flex-col sm:flex-row items-center justify-center gap-3 w-full sm:w-auto">
              <Button
                variant="primary"
                onClick={this.handleRetry}
                className="w-full sm:w-auto px-5"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Erneut versuchen</span>
              </Button>
              <Button
                variant="secondary"
                onClick={this.handleReload}
                className="w-full sm:w-auto px-5"
              >
                Seite neu laden
              </Button>
            </div>
          }
        />
      </div>
    );
  }
}
