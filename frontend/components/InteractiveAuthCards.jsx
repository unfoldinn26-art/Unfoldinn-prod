'use client';

import { useState, useEffect, useRef } from 'react';
import { ArrowRight, Mail, User, ShieldCheck, Lock } from 'lucide-react';
import GoogleSignInButton from './GoogleSignInButton';
import AppleSignInButton from './AppleSignInButton';
import Captcha from './Captcha';
import HoneypotField from './HoneypotField';
import { useUserAuth } from '../context/UserAuthContext';

/**
 * Editorial Auth Card (Sign-In & Sign-Up)
 * Supports Google Sign-In, Apple Sign-In, Passwordless 6-digit Email OTP, AND Password Sign-In (so legacy password accounts are never locked out).
 */
export default function InteractiveAuthCards({ onAuthenticated, defaultMode = 'login' }) {
  const {
    loginWithGoogle,
    loginWithApple,
    loginWithEmail,
    requestEmailOtp,
    verifyEmailOtpAndLogin
  } = useUserAuth();

  const [mode, setMode] = useState(defaultMode); // 'login' | 'register'
  const [step, setStep] = useState('choose'); // 'choose' | 'otp'
  const [usePasswordLogin, setUsePasswordLogin] = useState(false);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpInfoMsg, setOtpInfoMsg] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resending, setResending] = useState(false);

  const [captchaToken, setCaptchaToken] = useState('');
  const [resendCaptchaToken, setResendCaptchaToken] = useState('');
  const [hpWebsite, setHpWebsite] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const captchaRef = useRef(null);
  const resendCaptchaRef = useRef(null);
  const emailInputRef = useRef(null);

  useEffect(() => {
    setMode(defaultMode);
  }, [defaultMode]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setInterval(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [resendCooldown]);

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

  const handleAppleSuccess = async (payload) => {
    setError('');
    setSubmitting(true);
    try {
      const res = await loginWithApple(payload);
      onAuthenticated?.(res);
    } catch (err) {
      setError(err.message || 'Failed to sign in with Apple');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasswordSignIn = async (e) => {
    e?.preventDefault();
    setError('');
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await loginWithEmail({ email: cleanEmail, password });
      onAuthenticated?.(res);
    } catch (err) {
      setError(err.message || 'Invalid email or password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendOtp = async (e) => {
    e?.preventDefault();
    setError('');
    if (mode === 'register' && !name.trim()) {
      setError('Please enter your full name.');
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY && !captchaToken) {
      setError('Please complete the "I am not a robot" verification.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await requestEmailOtp({
        email: cleanEmail,
        name: name.trim() || undefined,
        captchaToken,
        _hp_website: hpWebsite
      });
      setOtpInfoMsg(
        res?.message || `If eligible, a 6-digit verification code has been sent to ${cleanEmail}.`
      );
      setResendCooldown(res?.retryAfterSeconds || 45);
      setOtpCode('');
      setStep('otp');
      setCaptchaToken('');
      setResendCaptchaToken('');
      captchaRef.current?.reset?.();
    } catch (err) {
      setError(err.message || 'Could not send verification code. Please try again.');
      setCaptchaToken('');
      captchaRef.current?.reset?.();
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || resending) return;
    if (process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY && !resendCaptchaToken) {
      setError('Please complete the "I am not a robot" verification before resending.');
      return;
    }
    setError('');
    setResending(true);
    try {
      const res = await requestEmailOtp({
        email: email.trim().toLowerCase(),
        name: name.trim() || undefined,
        captchaToken: resendCaptchaToken,
        _hp_website: hpWebsite
      });
      setResendCooldown(res?.retryAfterSeconds || 45);
      setResendCaptchaToken('');
      resendCaptchaRef.current?.reset?.();
      if (res?.message) setOtpInfoMsg(res.message);
    } catch (err) {
      if (err?.retryAfterSeconds) setResendCooldown(err.retryAfterSeconds);
      setResendCaptchaToken('');
      resendCaptchaRef.current?.reset?.();
      setError(err.message || 'Could not resend code');
    } finally {
      setResending(false);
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
        email: email.trim().toLowerCase(),
        otp: otpCode.trim(),
        name: name.trim() || undefined
      });
      onAuthenticated?.(res);
    } catch (err) {
      setError(err.message || 'Invalid or expired verification code');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-lg w-full mx-auto space-y-5">
      <HoneypotField value={hpWebsite} onChange={(val) => setHpWebsite(val)} />

      <div className="rounded-3xl bg-white dark:bg-[#1d192b] border border-line p-8 sm:p-10 space-y-6">
        {step === 'choose' && (
          <div className="space-y-6">
            <div className="space-y-1.5">
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-signal-deep dark:text-[#f6b47d] font-semibold">
                Unfoldinn Account
              </p>
              <h1 className="font-wix-display text-2xl sm:text-[28px] font-semibold text-ink dark:text-white tracking-tight">
                {mode === 'register' ? 'Create your account' : 'Welcome back'}
              </h1>
              <p className="font-wix-text text-sm text-ink-2 dark:text-[#c9c3d5]">
                {mode === 'register'
                  ? 'Quick 6-digit email verification — no password needed.'
                  : usePasswordLogin
                  ? 'Sign in using your email and account password.'
                  : 'Sign in with Google, a 6-digit email code, or your password.'}
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Authentication mode"
              className="grid grid-cols-2 p-1.5 rounded-full bg-paper-2 dark:bg-[#14111e] border border-line text-xs font-wix-text font-semibold"
            >
              <button
                role="tab"
                aria-selected={mode === 'login'}
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                className={`min-h-[42px] rounded-full transition-colors ${
                  mode === 'login'
                    ? 'bg-white dark:bg-[#29253a] text-ink dark:text-white border border-line'
                    : 'text-muted dark:text-[#b4acc6] hover:text-ink dark:hover:text-white'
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
                  setUsePasswordLogin(false);
                  setError('');
                }}
                className={`min-h-[42px] rounded-full transition-colors ${
                  mode === 'register'
                    ? 'bg-white dark:bg-[#29253a] text-ink dark:text-white border border-line'
                    : 'text-muted dark:text-[#b4acc6] hover:text-ink dark:hover:text-white'
                }`}
              >
                Create Account
              </button>
            </div>

            <div className="space-y-2.5">
              <GoogleSignInButton
                onSuccess={handleGoogleSuccess}
                onError={(msg) => setError(msg)}
                onFallbackClick={() => {
                  setError('Google sign-in is unavailable right now — please use your email below.');
                  emailInputRef.current?.focus();
                }}
              />
              <AppleSignInButton
                disabled={submitting}
                onSuccess={handleAppleSuccess}
                onError={(msg) => setError(msg)}
                onFallbackClick={() => {
                  setError('Apple sign-in is not configured yet — please use Google or your email below.');
                  emailInputRef.current?.focus();
                }}
              />
            </div>

            <div className="relative flex items-center justify-center">
              <div className="w-full h-px bg-line" />
              <span className="bg-white dark:bg-[#1d192b] px-3.5 text-[11px] font-mono uppercase tracking-wider text-muted dark:text-[#b4acc6] shrink-0">
                {usePasswordLogin && mode === 'login' ? 'or with password' : 'or with email code'}
              </span>
              <div className="w-full h-px bg-line" />
            </div>

            <form
              onSubmit={usePasswordLogin && mode === 'login' ? handlePasswordSignIn : handleSendOtp}
              className="space-y-4"
              noValidate
            >
              {mode === 'register' && (
                <div>
                  <label htmlFor="auth-name" className="field-label dark:text-white">
                    Full Name
                  </label>
                  <div className="relative">
                    <User size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted dark:text-[#b4acc6]" aria-hidden="true" />
                    <input
                      id="auth-name"
                      type="text"
                      autoComplete="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your full name"
                      className="field pl-11"
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="field-label dark:text-white">
                  Email Address
                </label>
                <div className="relative">
                  <Mail size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted dark:text-[#b4acc6]" aria-hidden="true" />
                  <input
                    ref={emailInputRef}
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="field pl-11"
                  />
                </div>
              </div>

              {mode === 'login' && usePasswordLogin && (
                <div>
                  <label htmlFor="auth-password" className="field-label dark:text-white">
                    Password
                  </label>
                  <div className="relative">
                    <Lock size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted dark:text-[#b4acc6]" aria-hidden="true" />
                    <input
                      id="auth-password"
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="field pl-11"
                    />
                  </div>
                </div>
              )}

              {!(mode === 'login' && usePasswordLogin) && (
                <div className="pt-1">
                  <Captcha
                    ref={captchaRef}
                    onVerify={(tok) => setCaptchaToken(tok)}
                    onExpired={() => setCaptchaToken('')}
                  />
                </div>
              )}

              {error && (
                <div role="alert" className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300 text-xs font-medium">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="btn-editorial w-full justify-center py-3.5 disabled:opacity-60"
              >
                <span>
                  {mode === 'login' && usePasswordLogin
                    ? submitting
                      ? 'Signing In...'
                      : 'Sign In with Password'
                    : submitting
                    ? 'Sending 6-Digit Code...'
                    : 'Send 6-Digit Verification Code'}
                </span>
                <ArrowRight size={15} aria-hidden="true" />
              </button>

              {mode === 'login' && (
                <div className="text-center pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setUsePasswordLogin((prev) => !prev);
                      setError('');
                    }}
                    className="text-xs font-medium text-ink-2 dark:text-[#c9c3d5] hover:text-ink dark:hover:text-white underline underline-offset-2"
                  >
                    {usePasswordLogin
                      ? 'Use a 6-digit email code instead'
                      : 'Have a password account? Sign in with password'}
                  </button>
                </div>
              )}
            </form>
          </div>
        )}

        {step === 'otp' && (
          <form onSubmit={handleOtpSubmit} className="space-y-5">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-signal-deep dark:text-[#f6b47d] font-semibold">
                <ShieldCheck size={14} aria-hidden="true" />
                <span>6-Digit Verification</span>
              </div>
              <h2 className="font-wix-display text-2xl font-semibold text-ink dark:text-white">
                Check your inbox
              </h2>
              <p className="font-wix-text text-sm text-ink-2 dark:text-[#c9c3d5] leading-relaxed">
                {otpInfoMsg}
              </p>
              <p className="text-xs text-muted dark:text-[#b4acc6]">
                Registered with a password?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setStep('choose');
                    setMode('login');
                    setUsePasswordLogin(true);
                    setError('');
                  }}
                  className="text-signal-deep dark:text-[#f6b47d] font-semibold underline"
                >
                  Sign in with password
                </button>
              </p>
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
                className="field text-center tracking-[0.45em] text-xl font-bold font-mono py-3.5"
              />
            </div>

            {resendCooldown === 0 && (
              <div className="pt-1">
                <Captcha
                  ref={resendCaptchaRef}
                  onVerify={(tok) => setResendCaptchaToken(tok)}
                  onExpired={() => setResendCaptchaToken('')}
                />
              </div>
            )}

            {error && (
              <div role="alert" className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300 text-xs font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="btn-editorial w-full justify-center py-3.5 disabled:opacity-50"
            >
              {submitting ? 'Verifying...' : 'Verify & Continue'}
            </button>

            <div className="flex items-center justify-between text-xs pt-1">
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setStep('choose');
                }}
                className="min-h-[44px] px-2 font-wix-text text-ink-2 dark:text-[#c9c3d5] hover:text-ink dark:hover:text-white font-semibold"
              >
                ← Change email
              </button>
              <button
                type="button"
                disabled={resendCooldown > 0 || resending}
                onClick={handleResendOtp}
                className="min-h-[44px] px-2 font-wix-text text-signal-deep dark:text-[#f6b47d] font-semibold hover:underline disabled:opacity-40"
              >
                {resendCooldown > 0
                  ? `Resend in ${resendCooldown}s`
                  : resending
                  ? 'Sending...'
                  : 'Resend Code'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
