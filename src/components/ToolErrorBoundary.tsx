import React from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { ActionButton } from '../core/ui';

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ToolErrorBoundary extends React.Component<
  { toolTitle?: string; onGoHome?: () => void; children: React.ReactNode },
  State
> {
  state: State = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error): void {
    console.error('[ToolErrorBoundary]', error);
  }

  reset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="mx-auto my-16 max-w-xl rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
          {this.props.toolTitle ? `${this.props.toolTitle} encountered an error` : 'Something went wrong'}
        </h2>
        <p className="mt-3 max-h-40 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-left font-mono text-xs text-[var(--text-secondary)]">
          {this.state.error?.message || 'Unexpected runtime error'}
        </p>
        <div className="mt-6 flex items-center justify-center gap-2.5">
          <ActionButton variant="primary" size="sm" onClick={this.reset} icon={<RotateCcw className="h-3.5 w-3.5" />}>
            Try Again
          </ActionButton>
          {this.props.onGoHome && (
            <ActionButton variant="secondary" size="sm" onClick={this.props.onGoHome} icon={<Home className="h-3.5 w-3.5" />}>
              Back to All Tools
            </ActionButton>
          )}
        </div>
      </div>
    );
  }
}
