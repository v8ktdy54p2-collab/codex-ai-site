import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: (reset: () => void) => ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  needsReload: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, needsReload: false };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const msg = error?.message || '';
    const needsReload =
      msg.includes('Invalid hook call') ||
      msg.includes('useState') ||
      msg.includes('dynamically imported module') ||
      msg.includes('Failed to fetch');
    return { hasError: true, needsReload };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[Codex AI UI Error]', error, info.componentStack);
  }

  reset = () => {
    if (this.state.needsReload && typeof window !== 'undefined') {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, needsReload: false });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback(this.reset);
      }

      return (
        <div className="flex min-h-[100dvh] w-full items-center justify-center bg-[#0B0F17] p-6 text-slate-100">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0E1420] p-6 text-center shadow-2xl space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-500/30 bg-rose-500/10 text-rose-400">
              <AlertCircle className="h-6 w-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="font-[family-name:var(--font-display)] text-lg font-semibold text-white">
                Произошёл сбой отображения
              </h2>
              <p className="text-sm text-slate-400">
                Ваши чаты сохранены. Нажмите кнопку ниже, чтобы продолжить работу.
              </p>
            </div>
            <button
              type="button"
              onClick={this.reset}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 px-5 text-sm font-medium text-white shadow-md shadow-cyan-500/20 hover:brightness-110"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Восстановить интерфейс</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
