'use client';

export default function GlobalError({ error, reset }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: 'system-ui, sans-serif', background: '#FAF8FF', color: '#29253A' }}>
        <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
          <div style={{ maxWidth: '440px', width: '100%', background: '#ffffff', borderRadius: '24px', border: '1px solid rgba(41,37,58,0.12)', padding: '32px', textAlign: 'center' }}>
            <h1 style={{ fontSize: '24px', margin: '0 0 12px' }}>Something went wrong</h1>
            <p style={{ fontSize: '14px', color: '#4C465D', lineHeight: 1.6, margin: '0 0 20px' }}>
              An unexpected error interrupted loading Unfoldinn. Please refresh or try again in a moment.
            </p>
            {error?.digest ? (
              <p style={{ fontSize: '11px', fontFamily: 'monospace', color: '#686579', marginBottom: '16px' }}>
                Ref: {error.digest}
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => reset?.()}
              style={{ border: 'none', borderRadius: '9999px', padding: '10px 22px', background: '#29253A', color: '#ffffff', fontSize: '14px', fontWeight: 600, cursor: 'pointer' }}
            >
              Reload Page
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
