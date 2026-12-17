'use client';

import { useState, useEffect, useRef } from 'react';
import { ArrowRight, ArrowLeft, Mail, Lock, User, ShieldCheck } from 'lucide-react';
import GoogleSignInButton from './GoogleSignInButton';
import Captcha from './Captcha';
import HoneypotField from './HoneypotField';
import { useUserAuth } from '../context/UserAuthContext';

/**
 * Editorial Auth Card (Sign-In & Sign-Up)
 * Inline email input on the entry screen (no extra "Sign in with Email" button hop),
 * followed by Password (+ reCAPTCHA on register) and 6-digit Email OTP.
 */
export default function InteractiveAuthCards({ onAuthenticated, defaultMode = 'login' }) {
  const {
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    requestEmailOtp,
    verifyEmailOtpAndLogin
  } = useUserAuth();

  const [mode, setMode] = useState(defaultMode); // 'login' | 'register'
  const [step, setStep] = useState('choose'); // 'choose' | 'password' | 'otp'

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpPurpose, setOtpPurpose] = useState('register');
  const [otpInfoMsg, setOtpInfoMsg] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);

  const [captchaToken, setCaptchaToken] = useState('');
  const [hpWebsite, setHpWebsite] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const captchaRef = useRef(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setInterval(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [resendCooldown]);

  const stepOrder = ['choose', 'password', 'otp'];
  const currentIdx = Math.max(0, stepOrder.indexOf(step));
  const progressPct = Math.round(((currentIdx + 1) / stepOrder.length) * 100);

  const handleGoogleSuccess = async (credential) => {
    setError('');
    setSubmitting(true);
    try {
      const res = await loginWithGoogle(credential);
      onAuthenticated?.(res);
    } catch (err) {
      setError(err.message || 'Failed to sign in with Google');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailEntrySubmit = (e) => {
    e?.preventDefault();
    setError('');
    if (mode === 'register' && !name.trim()) {
      setError('Please enter your full name.');
      return;
    }
    const cleanEmail = email.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    setStep('password');
  };

  const handleBack = () => {
    setError('');
    if (currentIdx > 0) {
      setStep(stepOrder[currentIdx - 1]);
    }
  };

  const handlePasswordSubmit = async (e) => {
    e?.preventDefault();
    setError('');
    if (!password || password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (mode === 'register' && process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY && !captchaToken) {
      setError('Please complete the "I am not a robot" verification.');
      return;
    }

    setSubmitting(true);
    try {
      const res = mode === 'register'
        ? await registerWithEmail({
            name: name.trim(),
            email: email.trim(),
            password,
            captchaToken,
            _hp_website: hpWebsite
          })
        : await loginWithEmail({
            email: email.trim(),
            password,
            _hp_website: hpWebsite
          });

      if (res?.requiresOtp) {
        setOtpPurpose(res.purpose || (mode === 'register' ? 'register' : 'login_2fa'));
        setOtpInfoMsg(res.message || `We sent a 6-digit verification code to ${email.trim().toLowerCase()}.`);
        setResendCooldown(res.retryAfterSeconds || 45);
        setOtpCode('');
        setStep('otp');
        captchaRef.current?.reset?.();
        return;
      }
      onAuthenticated?.(res);
    } catch (err) {
      setError(err.message || (mode === 'register' ? 'Could not create account' : 'Invalid email or password'));
      captchaRef.current?.reset?.();
    } finally {
      setSubmitting(false);
    }
  };

  const handleOtpSubmit = async (e) => {
    e?.preventDefault();
    setError('');
    if (otpCode.trim().length !== 6) {
      setError('Please enter the 6-digit verification code.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await verifyEmailOtpAndLogin({
        email: email.trim(),
        otp: otpCode.trim(),
        name: name.trim(),
        password
      });
      onAuthenticated?.(res);
    } catch (err) {
      setError(err.message || 'Invalid or expired verification code');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md w-full mx-auto space-y-4">
      <HoneypotField value={hpWebsite} onChange={setHpWebsite} />

      {/* Quiet Step Progress (only shown during Password / OTP steps) */}
      {step !== 'choose' && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
            <span>
              {mode === 'register' ? 'Create Account' : 'Sign In'} · Step {currentIdx + 1} of {stepOrder.length}
            </span>
            <span className="text-ink font-semibold tabular-nums">{progressPct}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-paper-3 overflow-hidden">
            <div
              className="h-full rounded-full bg-ink transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      )}

      <div className="rounded-2xl bg-white border border-line p-6 sm:p-8 space-y-5">
        {/* STEP 0: GOOGLE OR INLINE EMAIL INPUT */}
        {step === 'choose' && (
          <div className="space-y-5">
            <div className="space-y-1">
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-signal-deep font-semibold">
                Unfoldinn Account
              </p>
              <h1 className="font-wix-display text-2xl sm:text-[26px] font-semibold text-ink tracking-tight">
                {mode === 'register' ? 'Create your account' : 'Welcome back'}
              </h1>
              <p className="text-xs sm:text-sm text-ink-2">
                {mode === 'register'
                  ? 'Set up your mentoring space in under a minute.'
                  : 'Sign in with Google or your email address.'}
              </p>
            </div>

            {/* Mode Switcher */}
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="grid grid-cols-2 p-1 rounded-full bg-paper-2 border border-line text-xs font-semibold"
            >
              <button
                role="tab"
                aria-selected={mode === 'login'}
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                className={`min-h-[38px] rounded-full transition-colors ${
                  mode === 'login' ? 'bg-white text-ink border border-line' : 'text-muted hover:text-ink'
                }`}
              >
                Sign In
              </button>
              <button
                role="tab"
                aria-selected={mode === 'register'}
                type="button"
                onClick={() => {
                  setMode('register');
                  setError('');
                }}
                className={`min-h-[38px] rounded-full transition-colors ${
                  mode === 'register' ? 'bg-white text-ink border border-line' : 'text-muted hover:text-ink'
                }`}
              >
                Create Account
              </button>
            </div>

            <GoogleSignInButton onSuccess={handleGoogleSuccess} onError={(msg) => setError(msg)} />

            <div className="relative flex items-center justify-center">
              <div className="w-full h-px bg-line" />
              <span className="bg-white px-3 text-[11px] font-mono uppercase tracking-wider text-muted shrink-0">
                or with email
              </span>
              <div className="w-full h-px bg-line" />
            </div>

            {/* Inline Email (+ Name on Register) Form */}
            <form onSubmit={handleEmailEntrySubmit} className="space-y-3.5" noValidate>
              {mode === 'register' && (
                <div>
                  <label htmlFor="auth-name" className="field-label">
                    Full Name
                  </label>
                  <div className="relative">
                    <User size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
                    <input
                      id="auth-name"
                      type="text"
                      autoComplete="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your full name"
                      className="field pl-10"
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="field-label">
                  Email Address
                </label>
                <div className="relative">
                  <Mail size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="field pl-10"
                  />
                </div>
              </div>

              {error && (
                <div role="alert" className="p-3 rounded-xl bg-signal-soft border border-signal/40 text-signal-deep text-xs font-medium">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="btn-editorial w-full justify-center py-3 text-sm"
              >
                <span>{mode === 'register' ? 'Continue with Email' : 'Continue'}</span>
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            </form>
          </div>
        )}

        {/* STEP 1: PASSWORD (+ CAPTCHA FOR REGISTER) */}
        {step === 'password' && (
          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            <div className="space-y-1">
              <h2 className="font-wix-display text-xl font-semibold text-ink">
                {mode === 'register' ? 'Create a password' : 'Enter your password'}
              </h2>
              <p className="text-xs text-ink-2">
                {mode === 'register'
                  ? 'At least 6 characters to keep your account safe.'
                  : `Signing in as ${email.trim()}`}
              </p>
            </div>

            <div>
              <label htmlFor="auth-password" className="field-label">
                Password
              </label>
              <div className="relative">
                <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
                <input
                  id="auth-password"
                  type="password"
                  autoFocus
                  required
                  minLength={6}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="field pl-10"
                />
              </div>
            </div>

            {mode === 'register' && (
              <Captcha ref={captchaRef} onVerify={(tok) => setCaptchaToken(tok)} />
            )}

            {error && (
              <div role="alert" className="p-3 rounded-xl bg-signal-soft border border-signal/40 text-signal-deep text-xs font-medium">
                {error}
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-line">
              <button
                type="button"
                onClick={handleBack}
                className="inline-flex min-h-[44px] items-center gap-1.5 px-3 py-2 rounded-full text-xs font-semibold text-ink-2 hover:bg-paper-2 transition-colors"
              >
                <ArrowLeft size={14} aria-hidden="true" /> Back
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="btn-editorial text-xs py-2.5 px-5 disabled:opacity-50"
              >
                <span>{submitting ? 'Sending code...' : 'Send 6-Digit Code'}</span>
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            </div>
          </form>
        )}

        {/* STEP 2: 6-DIGIT EMAIL OTP */}
        {step === 'otp' && (
          <form onSubmit={handleOtpSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-signal-deep font-semibold">
                <ShieldCheck size={14} aria-hidden="true" />
                <span>Email Verification</span>
              </div>
              <h2 className="font-wix-display text-xl font-semibold text-ink">
                Enter your 6-digit code
              </h2>
              <p className="text-xs text-ink-2 leading-relaxed">{otpInfoMsg}</p>
            </div>

            <div>
              <label htmlFor="auth-otp" className="sr-only">
                6-digit verification code
              </label>
              <input
                id="auth-otp"
                type="text"
                autoFocus
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="000000"
                className="field text-center tracking-[0.45em] text-xl font-bold font-mono"
              />
            </div>

            {error && (
              <div role="alert" className="p-3 rounded-xl bg-signal-soft border border-signal/40 text-signal-deep text-xs font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="btn-editorial w-full justify-center py-3 text-sm disabled:opacity-50"
            >
              {submitting ? 'Verifying...' : 'Verify & Continue'}
            </button>

            <div className="flex items-center justify-between text-xs pt-1">
              <button
                type="button"
                onClick={handleBack}
                className="min-h-[40px] px-2 text-ink-2 hover:text-ink font-medium"
              >
                ← Back
              </button>
              <button
                type="button"
                disabled={resendCooldown > 0}
                onClick={async () => {
                  try {
                    await requestEmailOtp({ email: email.trim(), name: name.trim(), purpose: otpPurpose });
                    setResendCooldown(45);
                  } catch (e) {
                    setError(e.message || 'Could not resend code');
                  }
                }}
                className="min-h-[40px] px-2 text-signal-deep font-semibold hover:underline disabled:opacity-40"
              >
                {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Code'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
