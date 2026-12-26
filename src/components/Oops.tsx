import { Component, type ReactNode } from 'react';

/** A fault in one screen must never leave a blank page. The data on the phone is untouched. */
export class Oops extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex min-h-full flex-col items-center justify-center gap-4 p-8 text-center">
        <h1 className="text-2xl font-extrabold">Something went wrong on this screen</h1>
        <p className="text-muted">Your entries are safe on the phone.</p>
        <button
          className="press min-h-14 rounded-2xl bg-accent px-8 text-lg font-bold text-white"
          onClick={() => {
            location.hash = '#/';
            location.reload();
          }}
        >
          Open the home page
        </button>
        <p className="text-sm text-muted">{this.state.error.message}</p>
      </div>
    );
  }
}
