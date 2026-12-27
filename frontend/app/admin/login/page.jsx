'use client';

import { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Lock, Mail, Eye, EyeOff, ShieldCheck, ArrowRight, ArrowLeft } from 'lucide-react';
import { loginAdmin, verifyAdminOtp, resendAdminOtp } from '../../../lib/adminApi';
import Captcha from '../../../components/Captcha';
import HoneypotField from '../../../components/HoneypotField';

export default function AdminLogin() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otpStep, setOtpStep] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpInfoMsg, setOtpInfoMsg] = useState('');
  const [otpWarning, setOtpWarning] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [captchaToken, setCaptchaToken] = useState('');
  const [hpWebsite, setHpWebsite] = useState('');
  const captchaRef = useRef(null);
  const router = useRouter();

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setInterval(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [resendCooldown]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY && !captchaToken) {
      setError('Please complete the "I am not a robot" verification before signing in.');
      return;
    }

    setLoading(true);
    setError('');
    setOtpWarning('');

    try {
      const data = await loginAdmin(email.trim(), password, {
        captchaToken,
        _hp_website: hpWebsite
      });
      if (data.requiresOtp) {
        setOtpStep(true);
        setOtpCode('');
        setOtpInfoMsg(data.message || `Enter the 6-digit 2FA code sent to ${email.trim()}.`);
        if (data.emailDelivered === false) {
          setOtpWarning('Email delivery reported a delay. Check your spam folder or click Resend 2FA OTP once the timer finishes.');
        }
        setResendCooldown(data.retryAfterSeconds || 45);
        setCaptchaToken('');
        captchaRef.current?.reset();
      } else if (data.authenticated || data.token || data.admin) {
        router.push('/admin');
      } else {
        setError('Login failed, no session established.');
        setCaptchaToken('');
        captchaRef.current?.reset();
      }
    } catch (err) {
      if (err.code === 'LOCKED_OUT') {
        setError(err.message || 'Account temporarily locked due to repeated failed attempts. Please wait and try again.');
      } else {
        setError(err.message || 'Invalid email or password');
      }
      if (err.retryAfterSeconds) {
        setResendCooldown(err.retryAfterSeconds);
      }
      setCaptchaToken('');
      captchaRef.current?.reset();
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (otpCode.trim().length !== 6) {
      setError('Please enter the 6-digit 2FA code sent to your email.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const data = await verifyAdminOtp(email.trim(), otpCode.trim());
      if (data.authenticated || data.token || data.admin) {
        router.push('/admin');
      } else {
        setError('Verification failed, no session established.');
      }
    } catch (err) {
      if (err.code === 'EXPIRED_OR_NOT_FOUND') {
        setError('That 2FA code has expired or was replaced. Please request a fresh code.');
      } else if (err.code === 'LOCKED_OUT') {
        setError(err.message || 'Too many invalid attempts. Please wait before retrying.');
      } else {
        setError(err.message || 'Invalid or expired verification code');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0) return;
    setError('');
    setOtpWarning('');
    try {
      const data = await resendAdminOtp(email.trim());
      setResendCooldown(data.retryAfterSeconds || 45);
      setOtpInfoMsg(data.message || `Fresh 6-digit code sent to ${email.trim()}.`);
      if (data.emailDelivered === false) {
        setOtpWarning('Email delivery reported a delay. Check your mail configuration or retry in a moment.');
      }
    } catch (err) {
      if (err.retryAfterSeconds) {
        setResendCooldown(err.retryAfterSeconds);
      }
      setError(err.message || 'Could not resend code');
    }
  };

  return (
    <div className="min-h-screen bg-[#111720] flex items-center justify-center p-4 sm:p-6 relative overflow-hidden font-sans">
      <div className="w-full max-w-md relative z-10">
        <div className="mb-6 flex justify-between items-center">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-gray-400 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Public Site</span>
          </Link>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/60 border border-emerald-800/40 text-[11px] font-mono text-emerald-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            Secure Portal
          </span>
        </div>

        <div className="bg-[#18222E]/95 backdrop-blur-md rounded-3xl border border-white/10 shadow-2xl overflow-hidden p-8 sm:p-10">
          <div className="text-center pb-8 border-b border-white/10">
            <div className="w-14 h-14 mx-auto mb-4 bg-gradient-to-br from-amber-500/20 to-orange-500/10 rounded-2xl border border-amber-500/30 flex items-center justify-center shadow-inner">
              <svg className="w-8 h-8" viewBox="0 0 100 100" fill="none">
                <circle cx="50" cy="50" r="16" fill="#D97724" fillOpacity="0.25" />
                <circle cx="50" cy="50" r="9" fill="#D97724" />
                <path d="M 68 84 C 40 98 12 80 12 50 C 12 25 35 12 55 12 C 80 12 90 32 90 50 C 90 62 82 72 75 77" stroke="#FAF7F0" strokeWidth="6" strokeLinecap="round" />
                <rect x="76" y="76" width="14" height="14" rx="2" fill="#C85236" />
                <text x="83" y="86" fontSize="7.5" fill="#FFFFFF" textAnchor="middle" fontFamily="monospace" fontWeight="bold">UF</text>
              </svg>
            </div>

            <h1 className="text-2xl font-serif font-bold text-white tracking-tight">
              Unfoldinn
            </h1>
            <p className="text-xs text-gray-400 mt-1 uppercase tracking-widest font-mono">
              Founder&apos;s Administrative Portal
            </p>
          </div>

          <div className="pt-8">
            {error && (
              <div role="alert" className="mb-6 p-3.5 bg-red-950/40 border border-red-800/50 rounded-xl text-xs text-red-300 flex items-start gap-2.5">
                <span className="w-1.5 h-1.5 rounded-full bg-red-400 mt-1 flex-shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {!otpStep ? (
              <form onSubmit={handleSubmit} className="space-y-5">
                <HoneypotField value={hpWebsite} onChange={(val) => setHpWebsite(val)} />
                <div>
                  <label htmlFor="admin-login-email" className="block text-xs font-mono uppercase tracking-wider text-gray-300 mb-2">
                    Admin Email
                  </label>
                  <div className="relative">
                    <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-gray-400">
                      <Mail className="w-4 h-4" />
                    </div>
                    <input
                      id="admin-login-email"
                      type="email"
                      required
                      autoComplete="username"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full bg-[#111720]/80 border border-white/10 rounded-xl pl-10 pr-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-amber focus:ring-1 focus:ring-amber transition-colors"
                      placeholder="Enter admin email"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between items-center mb-2">
                    <label htmlFor="admin-login-password" className="block text-xs font-mono uppercase tracking-wider text-gray-300">
                      Password
                    </label>
                    <span className="text-[11px] text-gray-400 font-mono">
                      2FA OTP + 5-Attempt Lockout
                    </span>
                  </div>
                  <div className="relative">
                    <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-gray-400">
                      <Lock className="w-4 h-4" />
                    </div>
                    <input
                      id="admin-login-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full bg-[#111720]/80 border border-white/10 rounded-xl pl-10 pr-11 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-amber focus:ring-1 focus:ring-amber transition-colors"
                      placeholder="••••••••••••"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute inset-y-0 right-0 flex items-center pr-3.5 text-gray-400 hover:text-gray-200 transition-colors"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <Captcha
                  ref={captchaRef}
                  onVerify={setCaptchaToken}
                  onExpired={() => setCaptchaToken('')}
                  className="justify-center"
                />

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full mt-2 bg-gradient-to-r from-amber to-amber-600 hover:from-amber-600 hover:to-amber-700 text-[#111720] font-bold py-3.5 px-4 rounded-xl text-xs font-mono uppercase tracking-wider transition-all shadow-lg shadow-amber/20 hover:shadow-amber/30 disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {loading ? (
                    <div className="w-4 h-4 border-2 border-[#111720]/30 border-t-[#111720] rounded-full animate-spin" />
                  ) : (
                    <>
                      <span>Continue to 2FA OTP</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="space-y-5">
                <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-200 leading-relaxed">
                  {otpInfoMsg}
                </div>

                {otpWarning && (
                  <div role="status" className="p-3 rounded-xl bg-orange-950/50 border border-orange-600/40 text-xs text-orange-200 leading-relaxed">
                    {otpWarning}
                  </div>
                )}

                <div>
                  <label htmlFor="admin-login-otp" className="block text-xs font-mono uppercase tracking-wider text-gray-300 mb-2">
                    6-Digit Email 2FA Code
                  </label>
                  <input
                    id="admin-login-otp"
                    type="text"
                    autoFocus
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, ''))}
                    className="w-full bg-[#111720]/80 border border-white/15 rounded-xl px-4 py-3.5 text-center tracking-[0.45em] text-xl font-bold text-white placeholder-gray-600 focus:outline-none focus:border-amber focus:ring-1 focus:ring-amber"
                    placeholder="000000"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-gradient-to-r from-amber to-amber-600 hover:from-amber-600 hover:to-amber-700 text-[#111720] font-bold py-3.5 px-4 rounded-xl text-xs font-mono uppercase tracking-wider transition-all shadow-lg shadow-amber/20 disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {loading ? (
                    <div className="w-4 h-4 border-2 border-[#111720]/30 border-t-[#111720] rounded-full animate-spin" />
                  ) : (
                    <>
                      <span>Verify &amp; Enter Portal</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>

                <div className="flex items-center justify-between text-xs font-mono pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setOtpStep(false);
                      setOtpCode('');
                      setError('');
                      setOtpWarning('');
                    }}
                    className="text-gray-400 hover:text-white transition-colors"
                  >
                    ← Back
                  </button>
                  <button
                    type="button"
                    disabled={resendCooldown > 0}
                    onClick={handleResendOtp}
                    className="text-amber hover:underline disabled:opacity-40"
                  >
                    {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend 2FA OTP'}
                  </button>
                </div>
              </form>
            )}

            <div className="mt-8 pt-6 border-t border-white/10 text-center">
              <p className="text-[11px] text-gray-400 flex items-center justify-center gap-1.5 font-mono">
                <ShieldCheck className="w-3.5 h-3.5 text-amber" />
                <span>Authorized Founder &amp; Staff Access Only</span>
              </p>
            </div>
          </div>
        </div>

        <p className="text-center text-xs text-gray-400 mt-6 font-mono">
          Unfoldinn Mentoring © 2026 · Jaipur, Rajasthan, India
        </p>
      </div>
    </div>
  );
}
