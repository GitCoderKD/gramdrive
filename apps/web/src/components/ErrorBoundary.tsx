import React from 'react';
import { RefreshCw, AlertTriangle } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Something went wrong.' };
  }

  componentDidCatch(error: Error) {
    console.error('GramDrive runtime error:', error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          padding: 24,
          background: 'var(--md-surface-shell, #f8fafd)',
          color: 'var(--md-on-surface, #1f1f1f)',
          fontFamily: 'var(--font-sans, system-ui, sans-serif)',
        }}
      >
        <div
          style={{
            maxWidth: 440,
            background: 'var(--md-surface, #fff)',
            borderRadius: 24,
            padding: 32,
            textAlign: 'center',
            boxShadow: '0 6px 24px rgba(0,0,0,0.08)',
          }}
        >
          <AlertTriangle size={40} color="#d93025" style={{ marginBottom: 14 }} />
          <h2 style={{ margin: '0 0 8px', fontSize: 20 }}>GramDrive hit an unexpected error</h2>
          <p style={{ margin: '0 0 20px', fontSize: 13, color: '#5f6368', wordBreak: 'break-word' }}>
            {this.state.message}
          </p>
          <button
            className="md-btn md-btn-filled"
            onClick={() => window.location.reload()}
          >
            <RefreshCw size={16} /> Reload GramDrive
          </button>
        </div>
      </div>
    );
  }
}
