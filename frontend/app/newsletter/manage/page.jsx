'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import HoneypotField from '../../../components/HoneypotField';
import { manageNewsletterSubscription, requestNewsletterUnsubscribe } from '../../../lib/api';

function ManageNewsletterContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') || '';
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [requestEmail, setRequestEmail] = useState('');
  const [hpWebsite, setHpWebsite] = useState('');
  const [reqBusy, setReqBusy] = useState(false);
  const [reqMessage, setReqMessage] = useState('');
  const [reqError, setReqError] = useState('');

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

  const requestLink = async (e) => {
    e.preventDefault();
    if (!requestEmail.trim()) return;
    setReqBusy(true);
    setReqError('');
    setReqMessage('');
    try {
      const result = await requestNewsletterUnsubscribe({ email: requestEmail.trim(), _hp_website: hpWebsite });
      setReqMessage(result.message || 'If that email is subscribed, a fresh unsubscribe link has been sent.');
      setRequestEmail('');
      setHpWebsite('');
    } catch (err) {
      setReqError(err.message || 'Could not send unsubscribe link. Please try again later.');
    } finally {
      setReqBusy(false);
    }
  };

  return (
    <div className="min-h-[70vh] bg-[#FAF7F0] px-6 py-24 text-[#111720]">
      <section className="mx-auto max-w-xl space-y-6 rounded-2xl border border-[#e5dfef] bg-white p-8 shadow-sm">
        <div>
          <h1 className="text-2xl font-semibold">Manage newsletter subscription</h1>
          <p className="mt-2 text-sm text-slate-600">
            {token
              ? 'Confirm the preference change requested for this email address.'
              : 'Enter your email address below to receive a fresh unsubscribe link.'}
          </p>
        </div>

        {token && (
          <div className="border-b border-slate-100 pb-6">
            {message ? (
              <p role="status" className="text-sm font-medium text-emerald-700">{message}</p>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={confirm}
                className="rounded-lg bg-[#D97724] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#c2681e] disabled:opacity-50"
              >
                {busy ? 'Updating…' : 'Confirm preference change'}
              </button>
            )}
            {error ? <p role="alert" className="mt-3 text-sm text-red-700">{error}</p> : null}
          </div>
        )}

        <form onSubmit={requestLink} className="space-y-4">
          <h2 className="text-base font-semibold text-[#29253a]">Request a fresh unsubscribe link</h2>
          <HoneypotField value={hpWebsite} onChange={(val) => setHpWebsite(val)} />
          <div>
            <label htmlFor="newsletter-manage-email" className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-600">
              Email address
            </label>
            <input
              id="newsletter-manage-email"
              type="email"
              required
              value={requestEmail}
              onChange={(e) => setRequestEmail(e.target.value)}
              placeholder="name@example.com"
              className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#29253a] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={reqBusy}
            className="rounded-lg bg-[#29253a] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#3a3452] disabled:opacity-50"
          >
            {reqBusy ? 'Sending…' : 'Email me an unsubscribe link'}
          </button>
          {reqMessage ? <p role="status" className="text-sm font-medium text-emerald-700">{reqMessage}</p> : null}
          {reqError ? <p role="alert" className="text-sm text-red-700">{reqError}</p> : null}
        </form>
      </section>
    </div>
  );
}

export default function ManageNewsletterPage() {
  return <Suspense fallback={<div className="min-h-[50vh] p-8">Loading…</div>}><ManageNewsletterContent /></Suspense>;
}
