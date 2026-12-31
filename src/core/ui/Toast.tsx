import React, { createContext, useCallback, useContext, useState } from 'react';
import { CheckCircle2, AlertTriangle, Info, X, XCircle } from 'lucide-react';

export type ToastKind = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  kind: ToastKind;
}

interface ToastContextValue {
  toast: (title: string, opts?: { description?: string; kind?: ToastKind; durationMs?: number }) => void;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (title: string, opts: { description?: string; kind?: ToastKind; durationMs?: number } = {}) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const kind = opts.kind ?? 'info';
      const durationMs = opts.durationMs ?? 3200;
      setItems((prev) => [...prev.slice(-4), { id, title, description: opts.description, kind }]);
      window.setTimeout(() => dismiss(id), durationMs);
    },
    [dismiss]
  );

  const iconMap: Record<ToastKind, React.ReactNode> = {
    success: <CheckCircle2 className="h-4 w-4 text-[var(--text-primary)] shrink-0" />,
    error: <XCircle className="h-4 w-4 text-[var(--text-primary)] shrink-0" />,
    warning: <AlertTriangle className="h-4 w-4 text-[var(--text-secondary)] shrink-0" />,
    info: <Info className="h-4 w-4 text-[var(--text-secondary)] shrink-0" />,
  };

  return (
    <ToastContext.Provider value={{ toast, dismiss }}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0">
        {items.map((item) => (
          <div
            key={item.id}
            role="status"
            className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-3 text-sm shadow-lg"
          >
            <div className="mt-0.5">{iconMap[item.kind]}</div>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-[var(--text-primary)]">{item.title}</div>
              {item.description && (
                <div className="mt-0.5 text-xs text-[var(--text-secondary)]">{item.description}</div>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      toast: (title) => console.info('[toast]', title),
      dismiss: () => undefined,
    };
  }
  return ctx;
}
