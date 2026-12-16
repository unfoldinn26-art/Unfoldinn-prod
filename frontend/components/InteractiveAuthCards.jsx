'use client';

import { useState, useEffect, useRef } from 'react';
import { ArrowRight, ArrowLeft, Mail, Lock, User, ShieldCheck, Sparkles } from 'lucide-react';
import GoogleSignInButton from './GoogleSignInButton';
import Captcha from './Captcha';
import HoneypotField from './HoneypotField';
import { useUserAuth } from '../context/UserAuthContext';

/**
 * Interactive One-by-One Card Sign-Up & Sign-In Component
 * Used on both /login and the unauthenticated /book gate.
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
  // Steps:
  // register: 'choose' -> 'name' -> 'email' -> 'password' -> 'otp'
  // login:    'choose' -> 'email' -> 'password' -> 'otp'
  const [step, setStep] = useState('choose');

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

  const stepOrder = mode === 'register'
    ? ['choose', 'name', 'email', 'password', 'otp']
    : ['choose', 'email', 'password', 'otp'];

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

  const handleNext = () => {
    setError('');
    if (step === 'name') {
      if (!name.trim()) {
        setError('Please enter your full name.');
        return;
      }
      setStep('email');
      return;
    }
    if (step === 'email') {
      if (!email.trim() || !email.includes('@')) {
        setError('Please enter a valid email address.');
        return;
      }
      setStep('password');
      return;
    }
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
        ? await registerWithEmail({ name: name.trim(), email: email.trim(), password, captchaToken, _hp_website: hpWebsite })
        : await loginWithEmail({ email: email.trim(), password, _hp_website: hpWebsite });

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

      {/* Progress Bar (visible once inside email steps) */}
      {step !== 'choose' && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles size={12} className="text-[#D97724]" />
              {mode === 'register' ? 'Quick Sign Up' : 'Quick Sign In'} · Step {currentIdx + 1} of {stepOrder.length}
            </span>
            <span className="text-[#2E2A45] dark:text-amber-300 font-bold">{progressPct}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#2E2A45] via-[#6B5CA5] to-[#D97724] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      )}

      <div className="rounded-3xl bg-white dark:bg-[#1B182C] border border-slate-200/80 dark:border-white/10 shadow-xl p-6 sm:p-8 space-y-5">
        {error && (
          <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-medium">
            {error}
          </div>
        )}

        {/* STEP 0: CHOOSE GOOGLE OR EMAIL */}
        {step === 'choose' && (
          <div className="space-y-5">
            <div className="text-center space-y-1.5">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EDE7FF] dark:bg-white/10 text-[#2E2A45] dark:text-amber-300 text-xs font-semibold">
                <Sparkles size={12} className="text-[#D97724]" /> Unfoldinn Account
              </span>
              <h1 className="text-2xl font-bold text-[#1E1B2E] dark:text-white">
                {mode === 'register' ? 'Create your account' : 'Welcome back'}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sign in once — takes 20 seconds, one step at a time.
              </p>
            </div>

            <div className="grid grid-cols-2 p-1 rounded-2xl bg-slate-100 dark:bg-white/5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => { setMode('login'); setError(''); }}
                className={`py-2 rounded-xl transition-all ${mode === 'login' ? 'bg-white dark:bg-[#2E2A45] text-[#1E1B2E] dark:text-white shadow-xs' : 'text-slate-500'}`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => { setMode('register'); setError(''); }}
                className={`py-2 rounded-xl transition-all ${mode === 'register' ? 'bg-white dark:bg-[#2E2A45] text-[#1E1B2E] dark:text-white shadow-xs' : 'text-slate-500'}`}
              >
                Create Account
              </button>
            </div>

            <GoogleSignInButton onSuccess={handleGoogleSuccess} onError={(msg) => setError(msg)} />

            <div className="relative text-center text-xs text-slate-400">
              <span className="bg-white dark:bg-[#1B182C] px-3 relative z-10">or continue with email</span>
              <div className="absolute inset-x-0 top-1/2 h-px bg-slate-200 dark:bg-white/10" />
            </div>

            <button
              type="button"
              onClick={() => {
                setError('');
                setStep(mode === 'register' ? 'name' : 'email');
              }}
              className="w-full py-3.5 px-4 rounded-2xl bg-[#2E2A45] hover:bg-[#3d375c] text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-md transition-all"
            >
              <Mail size={16} />
              {mode === 'register' ? 'Sign up with Email' : 'Sign in with Email'}
              <ArrowRight size={16} />
            </button>
          </div>
        )}

        {/* STEP 1 (REGISTER): FULL NAME */}
        {step === 'name' && (
          <div className="space-y-4">
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-[#1E1B2E] dark:text-white">What should we call you?</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Your full name for your mentoring profile.</p>
            </div>
            <div className="relative">
              <User size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleNext()}
                placeholder="Enter your full name"
                className="w-full pl-11 pr-4 py-3.5 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
              />
            </div>
            <div className="flex justify-between pt-2">
              <button type="button" onClick={handleBack} className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-slate-500">
                <ArrowLeft size={14} /> Back
              </button>
              <button type="button" onClick={handleNext} className="inline-flex items-center gap-1.5 px-6 py-2.5 rounded-2xl bg-[#2E2A45] text-white text-sm font-semibold">
                Continue <ArrowRight size={15} />
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: EMAIL */}
        {step === 'email' && (
          <div className="space-y-4">
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-[#1E1B2E] dark:text-white">What&apos;s your email address?</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">We&apos;ll send a quick 6-digit verification code here.</p>
            </div>
            <div className="relative">
              <Mail size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="email"
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleNext()}
                placeholder="you@example.com"
                className="w-full pl-11 pr-4 py-3.5 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
              />
            </div>
            <div className="flex justify-between pt-2">
              <button type="button" onClick={handleBack} className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-slate-500">
                <ArrowLeft size={14} /> Back
              </button>
              <button type="button" onClick={handleNext} className="inline-flex items-center gap-1.5 px-6 py-2.5 rounded-2xl bg-[#2E2A45] text-white text-sm font-semibold">
                Continue <ArrowRight size={15} />
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: PASSWORD (+ CAPTCHA FOR REGISTER) */}
        {step === 'password' && (
          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-[#1E1B2E] dark:text-white">
                {mode === 'register' ? 'Create a password' : 'Enter your password'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {mode === 'register' ? 'At least 6 characters to keep your account safe.' : `Signing in as ${email}`}
              </p>
            </div>
            <div className="relative">
              <Lock size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="password"
                autoFocus
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min 6 characters)"
                className="w-full pl-11 pr-4 py-3.5 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
              />
            </div>
            {mode === 'register' && (
              <Captcha ref={captchaRef} onVerify={(tok) => setCaptchaToken(tok)} />
            )}
            <div className="flex justify-between pt-2">
              <button type="button" onClick={handleBack} className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-slate-500">
                <ArrowLeft size={14} /> Back
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-6 py-2.5 rounded-2xl bg-gradient-to-r from-[#D97724] to-[#E07A28] text-white text-sm font-semibold shadow-md disabled:opacity-50"
              >
                {submitting ? 'Sending code...' : 'Send 6-Digit Code'} <ArrowRight size={15} />
              </button>
            </div>
          </form>
        )}

        {/* STEP 4: 6-DIGIT EMAIL OTP */}
        {step === 'otp' && (
          <form onSubmit={handleOtpSubmit} className="space-y-4">
            <div className="space-y-1 text-center">
              <div className="w-11 h-11 rounded-2xl bg-[#EDE7FF] dark:bg-white/10 text-[#2E2A45] dark:text-amber-300 flex items-center justify-center mx-auto mb-2">
                <ShieldCheck size={22} />
              </div>
              <h2 className="text-xl font-bold text-[#1E1B2E] dark:text-white">Enter your 6-digit code</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">{otpInfoMsg}</p>
            </div>

            <input
              type="text"
              autoFocus
              inputMode="numeric"
              maxLength={6}
              required
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="000000"
              className="w-full px-4 py-3.5 text-center tracking-[0.45em] text-xl font-bold rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
            />

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-[#D97724] to-[#E07A28] text-white text-sm font-bold shadow-md disabled:opacity-50"
            >
              {submitting ? 'Verifying...' : 'Verify & Continue'}
            </button>

            <div className="flex justify-between text-xs pt-1">
              <button type="button" onClick={handleBack} className="text-slate-500 hover:underline">
                Back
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
                className="text-[#D97724] font-semibold disabled:opacity-40"
              >
                {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
