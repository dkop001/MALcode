/**
 * ErrorBoundary — catches React render errors and shows a visible fallback
 * instead of a blank/white screen. Forwards errors to main process via IPC.
 */

import React, { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error: Error): State {
    // Forward to main process log via preload bridge (never import 'electron' in renderer)
    try {
      window.copilotApi?.reportError?.({
        message: error.message ?? 'Unknown render error',
        filename: 'renderer',
        lineno: 0,
        colno: 0,
      });
    } catch {
      // best effort
    }
    return { hasError: true, error, errorInfo: null };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ErrorBoundary caught:', error, errorInfo);
    this.setState({ errorInfo });
  }

  reset = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        this.props.fallback || (
          <div className="flex flex-col items-center justify-center h-full text-slate-300 bg-slate-900 p-4">
            <div className="w-12 h-12 rounded-full bg-red-500/20 text-red-500 flex items-center justify-center mb-4">
              ⚠️
            </div>
            <h2 className="text-lg font-medium mb-2">Renderer error</h2>
            <p className="text-sm text-slate-400 mb-4 max-w-xs text-center break-all">
              {this.state.error?.message ?? 'Unknown error'}
            </p>
            <button
              onClick={this.reset}
              className="px-4 py-2 rounded bg-indigo-600 hover:bg-indigo-500 text-sm text-white transition"
            >
              Try again
            </button>
          </div>
        )
      );
    }

    return this.props.children;
  }
}
