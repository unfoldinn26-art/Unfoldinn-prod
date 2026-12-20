'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { manageNewsletterSubscription } from '../../../lib/api';

function ManageNewsletterContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') || '';
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await manageNewsletterSubscription(token);
      setMessage(result.message || 'Your newsletter preference has been updated.');
    } catch (err) {
      setError(err.message || 'This confirmation link is invalid or expired.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-[70vh] bg-[#FAF7F0] px-6 py-20 text-[#111720]">
      <section className="mx-auto max-w-xl rounded-2xl bg-white p-8 shadow-sm">
        <h1 className="text-2xl font-semibold">Manage newsletter subscription</h1>
        <p className="mt-3 text-slate-600">Confirm the change requested for this email address.</p>
        {message ? <p className="mt-6 text-emerald-700">{message}</p> : (
          <button type="button" disabled={!token || busy} onClick={confirm} className="mt-6 rounded-lg bg-[#D97724] px-5 py-3 font-semibold text-white disabled:opacity-50">
            {busy ? 'Updating…' : 'Confirm preference change'}
          </button>
        )}
        {error ? <p role="alert" className="mt-4 text-red-700">{error}</p> : null}
      </section>
    </main>
  );
}

export default function ManageNewsletterPage() {
  return <Suspense fallback={<main className="p-8">Loading…</main>}><ManageNewsletterContent /></Suspense>;
}
