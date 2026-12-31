import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected error occurred.' };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('App ErrorBoundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#0e1117] p-6 text-[#f8fafc]">
          <div className="w-full max-w-md rounded-2xl border border-red-500/40 bg-[#181d27] p-6 text-center shadow-2xl">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-red-500/15 text-red-400">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h1 className="text-lg font-black text-white">Something went wrong</h1>
            <p className="mt-2 break-words rounded-lg bg-[#0e1117] p-3 font-mono text-[11px] text-red-200">
              {this.state.message}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="btn-chess-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reload Page
              </button>
              <button
                type="button"
                onClick={() => {
                  try {
                    localStorage.removeItem('nyca27_runtime_config_v1');
                  } catch {
                    // ignore
                  }
                  window.location.reload();
                }}
                className="btn-chess-secondary px-4 py-2 text-xs"
              >
                Reset Local Cache &amp; Reload
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
