'use client';

import { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  MessageCircle,
  User,
  GraduationCap,
  Users,
  Building2,
  Compass,
  Sparkles,
  Check,
  Phone,
  MapPin,
  Camera,
  X
} from 'lucide-react';
import { useUserAuth } from '../../context/UserAuthContext';
import AvatarCropperModal from '../../components/AvatarCropperModal';

const ROLE_OPTIONS = [
  { value: 'student', label: 'Student / Young Adult', sub: 'Exploring studies, career, or next steps', icon: GraduationCap },
  { value: 'parent', label: 'Parent / Guardian', sub: 'Seeking clarity & support for my child', icon: Users },
  { value: 'institution', label: 'Institution / Educator', sub: 'School, college, or university partner', icon: Building2 },
  { value: 'other', label: 'Working / Exploring', sub: 'Career transition or personal clarity', icon: Compass }
];

const CURRENT_STAGE_OPTIONS = [
  'School (Class 11–12)',
  'College (UG)',
  'Postgraduate',
  'Working',
  'Taking a gap / figuring things out',
  'Other'
];

const SOURCE_OPTIONS = [
  'Friend / Classmate',
  'Parent / Family',
  'LinkedIn',
  'Instagram / Social Media',
  'School / College / University',
  'Search / Website',
  'Other'
];

const MEDIA_BASE = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL || 'https://media.unfoldinn.com').replace(/\/+$/, '');
const PRESET_AVATARS = Array.from({ length: 15 }, (_, i) => {
  const num = String(i + 1).padStart(2, '0');
  return `${MEDIA_BASE}/avatars/presets/avatar-${num}.webp`;
});

function OnboardingContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialNext = searchParams.get('next') || '/book';

  const { user, loading, isAuthenticated, completeOnboarding } = useUserAuth();

  // Choice screen shown first for brand-new users: 'welcome' | 'quest'
  const [phase, setPhase] = useState('welcome');
  const [targetDestination, setTargetDestination] = useState(initialNext);
  const [stepIdx, setStepIdx] = useState(0);

  const [formData, setFormData] = useState({
    name: '',
    avatar: '',
    userType: 'student',
    age: '',
    parentName: '',
    parentPhone: '',
    parentEmail: '',
    parentRelation: 'Parent / Guardian',
    parentConsentConfirmed: false,
    dpdpConsentConfirmed: false,
    whereCurrently: '',
    institutionOrOrg: '',
    city: '',
    phone: '',
    source: '',
    referredBy: ''
  });

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [pendingAvatarSrc, setPendingAvatarSrc] = useState(null);

  useEffect(() => {
    if (!loading && !isAuthenticated) {
      router.replace(`/login?next=${encodeURIComponent(initialNext)}`);
    }
  }, [loading, isAuthenticated, router, initialNext]);

  useEffect(() => {
    if (user) {
      setFormData((prev) => ({
        ...prev,
        name: user.name || prev.name,
        avatar: user.avatar || prev.avatar,
        userType: user.userType || prev.userType,
        age: user.age ? String(user.age) : prev.age,
        parentName: user.parentName || prev.parentName,
        parentPhone: user.parentPhone || prev.parentPhone,
        parentEmail: user.parentEmail || prev.parentEmail,
        parentConsentConfirmed: Boolean(user.parentConsentConfirmed),
        dpdpConsentConfirmed: Boolean(user.dpdpConsentConfirmed || user.onboardingCompleted),
        whereCurrently: user.whereCurrently || prev.whereCurrently,
        institutionOrOrg: user.institutionOrOrg || prev.institutionOrOrg,
        city: user.city || prev.city,
        phone: user.phone || prev.phone,
        source: user.source || prev.source,
        referredBy: user.referredBy || prev.referredBy
      }));
      // Returning onboarded users editing profile jump straight into the quest
      if (user.onboardingCompleted) {
        setPhase('quest');
      }
    }
  }, [user]);

  const numericAge = Number(formData.age);
  const isUnder18 =
    formData.userType === 'student' &&
    formData.age !== '' &&
    !isNaN(numericAge) &&
    numericAge < 18;

  // Dynamic step list (100% of original fields; Under-18 parent card appears dynamically when age < 18)
  const steps = [
    { id: 'role', title: 'First things first — who are you?' },
    { id: 'nameAge', title: formData.userType === 'student' ? 'Confirm your name & age' : 'Confirm your full name' },
    ...(isUnder18 ? [{ id: 'parent', title: 'Parent / Guardian Safeguarding (Under 18)' }] : []),
    { id: 'stage', title: 'Where are you in your journey right now?' },
    { id: 'context', title: 'Where are you studying or based?' },
    { id: 'phone', title: 'Where should we send your session link?' },
    { id: 'consent', title: 'Almost ready — one quick privacy check' }
  ];

  const safeStepIdx = Math.min(stepIdx, steps.length - 1);
  const currentStep = steps[safeStepIdx];
  const progressPct = Math.round(((safeStepIdx + 1) / steps.length) * 100);

  const goNext = () => {
    setError('');
    if (currentStep.id === 'nameAge') {
      if (!formData.name.trim()) {
        setError('Please enter your full name.');
        return;
      }
      if (formData.userType === 'student' && (!formData.age || isNaN(numericAge) || numericAge < 10 || numericAge > 99)) {
        setError('Please enter a valid age between 10 and 99.');
        return;
      }
    }
    if (currentStep.id === 'parent') {
      const cleanParentPhone = (formData.parentPhone || '').replace(/[^0-9]/g, '');
      if (!formData.parentName.trim() || cleanParentPhone.length < 10 || !formData.parentEmail.trim()) {
        setError('Please provide parent/guardian name, 10-digit mobile number, and email.');
        return;
      }
      if (!formData.parentConsentConfirmed) {
        setError('Please confirm parent/guardian consent to continue.');
        return;
      }
    }
    if (currentStep.id === 'phone') {
      const cleanPhone = (formData.phone || '').replace(/[^0-9]/g, '');
      if (cleanPhone.length < 10) {
        setError('Please enter a valid 10-digit mobile / WhatsApp number.');
        return;
      }
    }
    if (safeStepIdx < steps.length - 1) {
      setStepIdx(safeStepIdx + 1);
    }
  };

  const goBack = () => {
    setError('');
    if (safeStepIdx > 0) {
      setStepIdx(safeStepIdx - 1);
    } else if (!user?.onboardingCompleted) {
      setPhase('welcome');
    }
  };

  const handleAvatarFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');

    const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setError('Please choose a JPG, PNG, or WebP image for your profile photo.');
      e.target.value = '';
      return;
    }
    if (file.size > 1024 * 1024) {
      setError('Profile photo must be 1 MB or smaller.');
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      setPendingAvatarSrc(String(reader.result || ''));
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleComplete = async (e) => {
    e?.preventDefault();
    setError('');
    if (!formData.dpdpConsentConfirmed) {
      setError('Please confirm the DPDP privacy & non-clinical mentoring notice to finish.');
      return;
    }

    setSubmitting(true);
    try {
      await completeOnboarding({
        ...formData,
        age: formData.age ? Number(formData.age) : undefined
      });
      router.push(targetDestination);
    } catch (err) {
      setError(err.message || 'Could not save your profile. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const firstName = (user?.name || formData.name || 'Friend').split(' ')[0];

  if (loading || !isAuthenticated) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-[#2E2A45] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // =========================================================================
  // WELCOME CHOICE SCREEN (First-Time Signup: Start Conversation vs Profile)
  // =========================================================================
  if (phase === 'welcome') {
    return (
      <div className="min-h-[82vh] flex items-center justify-center px-4 py-14 bg-gradient-to-b from-[#FAF8FF] via-white to-[#FFF8F2] dark:from-[#0f0e17] dark:via-[#141221] dark:to-[#0f0e17]">
        <div className="max-w-2xl w-full space-y-8 text-center">
          <div className="space-y-3">
            <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#EDE7FF] dark:bg-white/10 text-[#2E2A45] dark:text-[#D5C9F7] text-xs font-semibold tracking-wide">
              <Sparkles size={13} className="text-[#D97724]" /> Welcome to Unfoldinn
            </span>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#1E1B2E] dark:text-white">
              Hey {firstName}, what would you like to do first?
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 max-w-lg mx-auto">
              You only set up your profile once — takes under 45 seconds, one quick question at a time.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-4 text-left">
            <button
              type="button"
              onClick={() => {
                setTargetDestination('/book');
                setPhase('quest');
                setStepIdx(0);
              }}
              style={{ backgroundColor: '#2E2A45', color: '#ffffff' }}
              className="group relative p-6 rounded-3xl bg-[#2E2A45] text-white shadow-xl hover:shadow-2xl hover:-translate-y-1 transition-all duration-200 border border-white/15"
            >
              <div className="w-12 h-12 rounded-2xl bg-[#D97724] text-white flex items-center justify-center mb-5 group-hover:scale-105 transition-transform">
                <MessageCircle size={22} className="text-white" />
              </div>
              <h2 className="text-xl font-bold text-white mb-1.5 flex items-center justify-between">
                <span className="text-white">Start a Conversation</span>
                <ArrowRight size={18} className="text-amber-300 group-hover:translate-x-1 transition-transform" />
              </h2>
              <p className="text-xs sm:text-sm text-white/80 leading-relaxed">
                Answer a few quick prompts &amp; jump straight into booking your 1-on-1 mentoring session.
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setTargetDestination('/dashboard');
                setPhase('quest');
                setStepIdx(0);
              }}
              className="group relative p-6 rounded-3xl bg-white dark:bg-[#1B182C] text-[#1E1B2E] dark:text-white shadow-md hover:shadow-xl hover:-translate-y-1 transition-all duration-200 border border-slate-200 dark:border-white/10"
            >
              <div className="w-12 h-12 rounded-2xl bg-[#EDE7FF] dark:bg-white/10 text-[#2E2A45] dark:text-amber-300 flex items-center justify-center mb-5 group-hover:scale-105 transition-transform">
                <User size={22} />
              </div>
              <h2 className="text-xl font-bold mb-1.5 flex items-center justify-between">
                Go to Profile
                <ArrowRight size={18} className="text-[#D97724] group-hover:translate-x-1 transition-transform" />
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-300 leading-relaxed">
                Complete your quick profile setup and head to your personal Mentee Dashboard.
              </p>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // INTERACTIVE ONE-BY-ONE QUEST FLOW
  // =========================================================================
  return (
    <div className="min-h-[84vh] flex flex-col justify-center px-4 py-10 bg-gradient-to-b from-[#FAF8FF] via-white to-[#FFF8F2] dark:from-[#0f0e17] dark:via-[#141221] dark:to-[#0f0e17]">
      <div className="max-w-xl w-full mx-auto space-y-6">
        {/* Progress Header */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#D97724]" />
              One-Time Quick Setup · Question {safeStepIdx + 1} of {steps.length}
            </span>
            <span className="text-[#2E2A45] dark:text-amber-300 font-bold">{progressPct}%</span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#2E2A45] via-[#6B5CA5] to-[#D97724] transition-all duration-300 ease-out"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Interactive Question Card */}
        <div className="rounded-3xl bg-white dark:bg-[#1B182C] border border-slate-200/80 dark:border-white/10 shadow-xl p-6 sm:p-8 space-y-6 transition-all">
          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-[#1E1B2E] dark:text-white leading-snug">
              {currentStep.title}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Saved once — you won&apos;t be asked this again when booking future conversations.
            </p>
          </div>

          {error && (
            <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-medium">
              {error}
            </div>
          )}

          {/* STEP 1: ROLE */}
          {currentStep.id === 'role' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {ROLE_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const selected = formData.userType === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setFormData((p) => ({ ...p, userType: opt.value }));
                      setError('');
                      setTimeout(() => setStepIdx((i) => i + 1), 160);
                    }}
                    className={`p-4 rounded-2xl border-2 text-left transition-all duration-150 hover:-translate-y-0.5 ${
                      selected
                        ? 'border-[#D97724] bg-amber-50/70 dark:bg-[#D97724]/15 shadow-sm'
                        : 'border-slate-200 dark:border-white/10 hover:border-[#2E2A45]/40'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <Icon size={20} className={selected ? 'text-[#D97724]' : 'text-[#2E2A45] dark:text-slate-300'} />
                      {selected && <Check size={16} className="text-[#D97724]" />}
                    </div>
                    <div className="font-bold text-sm text-[#1E1B2E] dark:text-white">{opt.label}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{opt.sub}</div>
                  </button>
                );
              })}
            </div>
          )}

          {/* STEP 2: FULL NAME & AGE */}
          {currentStep.id === 'nameAge' && (
            <div className="space-y-4">
              {/* Optional Profile Photo / Avatar (Preset OR Private Upload Max 1 MB) */}
              <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-white/5 space-y-3">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-2xl overflow-hidden bg-[#2E2A45]/10 dark:bg-white/10 border border-slate-200 dark:border-white/15 flex items-center justify-center shrink-0">
                    {formData.avatar ? (
                      <img
                        src={formData.avatar}
                        alt="Profile preview"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <User size={22} className="text-[#2E2A45] dark:text-slate-300" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-[#1E1B2E] dark:text-white">
                      Profile Avatar <span className="font-normal text-slate-500">(Optional)</span>
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Pick an avatar below or upload your own (max 1 MB, private to you &amp; mentor).
                    </p>
                    <div className="flex flex-wrap items-center gap-2 mt-1.5">
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white dark:bg-white/10 border border-slate-200 dark:border-white/15 text-xs font-semibold text-[#1E1B2E] dark:text-white cursor-pointer hover:border-[#D97724] transition-colors">
                        <Camera size={13} />
                        <span>{formData.avatar?.startsWith('data:') ? 'Change Photo' : 'Upload & Crop'}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={handleAvatarFileChange}
                          className="sr-only"
                        />
                      </label>
                      {formData.avatar && (
                        <button
                          type="button"
                          onClick={() => setFormData((p) => ({ ...p, avatar: '' }))}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs text-slate-500 hover:text-red-600 transition-colors"
                        >
                          <X size={13} />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* 15 Preset Avatars Grid */}
                <div>
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-2">
                    Or choose an Unfoldinn avatar
                  </p>
                  <div className="grid grid-cols-5 sm:grid-cols-8 gap-2">
                    {PRESET_AVATARS.map((url, idx) => {
                      const selected = formData.avatar === url;
                      return (
                        <button
                          key={url}
                          type="button"
                          onClick={() => setFormData((p) => ({ ...p, avatar: url }))}
                          aria-label={`Select preset avatar ${idx + 1}`}
                          aria-pressed={selected}
                          className={`relative aspect-square rounded-xl overflow-hidden border-2 transition-all hover:scale-105 ${
                            selected
                              ? 'border-[#D97724] ring-2 ring-[#D97724]/30 scale-105'
                              : 'border-transparent hover:border-slate-300 dark:hover:border-white/30'
                          }`}
                        >
                          <img
                            src={url}
                            alt={`Avatar ${idx + 1}`}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                  Full Name *
                </label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) => setFormData((p) => ({ ...p, name: e.target.value }))}
                  placeholder="Your full name"
                  className="w-full px-4 py-3 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
                />
              </div>

              {formData.userType === 'student' && (
                <div className="space-y-3">
                  <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Your Age *
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {[16, 17, 18, 19, 20, 21, 22, 23, 24, 25].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setFormData((p) => ({ ...p, age: String(preset) }));
                          setError('');
                        }}
                        className={`px-3.5 py-2 rounded-xl text-sm font-bold border transition-all ${
                          String(formData.age) === String(preset)
                            ? 'bg-[#2E2A45] text-white border-[#2E2A45] shadow-sm scale-105'
                            : 'bg-slate-50 dark:bg-white/5 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-white/10 hover:border-[#D97724]'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <input
                    type="number"
                    min={10}
                    max={99}
                    value={formData.age}
                    onChange={(e) => setFormData((p) => ({ ...p, age: e.target.value }))}
                    onKeyDown={(e) => e.key === 'Enter' && goNext()}
                    placeholder="Or type exact age (10–99)"
                    className="w-full px-4 py-3 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
                  />
                </div>
              )}
            </div>
          )}

          {/* STEP 3 (CONDITIONAL): UNDER-18 PARENT CONSENT */}
          {currentStep.id === 'parent' && (
            <div className="space-y-3.5">
              <div className="p-3.5 rounded-2xl bg-amber-50/80 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/20 text-xs text-amber-900 dark:text-amber-200">
                Under India&apos;s DPDP Act (Section 9) for minors under 18, please share your parent/guardian&apos;s name, relationship, phone number, email address, and confirm their consent.
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={formData.parentName}
                  onChange={(e) => setFormData((p) => ({ ...p, parentName: e.target.value }))}
                  placeholder="Parent / Guardian Full Name *"
                  className="w-full px-4 py-3 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
                />
                <input
                  type="text"
                  value={formData.parentRelation}
                  onChange={(e) => setFormData((p) => ({ ...p, parentRelation: e.target.value }))}
                  placeholder="Relation (e.g. Father, Mother, Guardian)"
                  className="w-full px-4 py-3 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <input
                  type="tel"
                  value={formData.parentPhone}
                  onChange={(e) => setFormData((p) => ({ ...p, parentPhone: e.target.value }))}
                  placeholder="Parent Mobile (10 digits) *"
                  className="w-full px-4 py-3 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
                />
                <input
                  type="email"
                  value={formData.parentEmail}
                  onChange={(e) => setFormData((p) => ({ ...p, parentEmail: e.target.value }))}
                  placeholder="Parent Email Address *"
                  className="w-full px-4 py-3 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
                />
              </div>
              <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-slate-50 dark:bg-white/5 cursor-pointer text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={formData.parentConsentConfirmed}
                  onChange={(e) => setFormData((p) => ({ ...p, parentConsentConfirmed: e.target.checked }))}
                  className="mt-0.5 w-4 h-4 accent-[#D97724]"
                />
                <span>My parent/guardian knows about Unfoldinn, will receive a safeguarding notice via email, and consents to my non-clinical mentoring sessions.</span>
              </label>
            </div>
          )}

          {/* STEP 4: CURRENT STAGE */}
          {currentStep.id === 'stage' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {CURRENT_STAGE_OPTIONS.map((stage) => {
                const selected = formData.whereCurrently === stage;
                return (
                  <button
                    key={stage}
                    type="button"
                    onClick={() => {
                      setFormData((p) => ({ ...p, whereCurrently: stage }));
                      setTimeout(() => setStepIdx((i) => i + 1), 150);
                    }}
                    className={`px-4 py-3.5 rounded-2xl border-2 text-left text-sm font-semibold transition-all flex items-center justify-between ${
                      selected
                        ? 'border-[#D97724] bg-amber-50/70 dark:bg-[#D97724]/15 text-[#1E1B2E] dark:text-white'
                        : 'border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:border-[#2E2A45]/40'
                    }`}
                  >
                    <span>{stage}</span>
                    {selected && <Check size={16} className="text-[#D97724] shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}

          {/* STEP 5: INSTITUTION & CITY */}
          {currentStep.id === 'context' && (
            <div className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                  School, College, or Workplace (Optional)
                </label>
                <input
                  type="text"
                  value={formData.institutionOrOrg}
                  onChange={(e) => setFormData((p) => ({ ...p, institutionOrOrg: e.target.value }))}
                  placeholder="e.g. JKLU Jaipur, DU, Infosys..."
                  className="w-full px-4 py-3 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5 flex items-center gap-1">
                  <MapPin size={13} /> City
                </label>
                <input
                  type="text"
                  value={formData.city}
                  onChange={(e) => setFormData((p) => ({ ...p, city: e.target.value }))}
                  onKeyDown={(e) => e.key === 'Enter' && goNext()}
                  placeholder="e.g. Jaipur, Delhi, Bengaluru"
                  className="w-full px-4 py-3 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
                />
              </div>
            </div>
          )}

          {/* STEP 6: PHONE / WHATSAPP */}
          {currentStep.id === 'phone' && (
            <div className="space-y-3">
              <div className="relative">
                <Phone size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="tel"
                  value={formData.phone}
                  onChange={(e) => setFormData((p) => ({ ...p, phone: e.target.value }))}
                  onKeyDown={(e) => e.key === 'Enter' && goNext()}
                  placeholder="10-digit Mobile / WhatsApp Number *"
                  className="w-full pl-11 pr-4 py-3.5 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-base font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
                />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Used only for session reminders and sharing your private Google Meet link. Never shared with third parties.
              </p>
            </div>
          )}

          {/* STEP 7: DPDP CONSENT + SOURCE */}
          {currentStep.id === 'consent' && (
            <div className="space-y-4">
              <div>
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                  How did you hear about Unfoldinn? (Optional)
                </p>
                <div className="flex flex-wrap gap-2">
                  {SOURCE_OPTIONS.map((src) => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setFormData((p) => ({ ...p, source: src }))}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                        formData.source === src
                          ? 'bg-[#2E2A45] text-white border-[#2E2A45]'
                          : 'bg-slate-50 dark:bg-white/5 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-white/10'
                      }`}
                    >
                      {src}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                  Referred by (Optional)
                </label>
                <input
                  type="text"
                  value={formData.referredBy}
                  onChange={(e) => setFormData((p) => ({ ...p, referredBy: e.target.value }))}
                  placeholder="Name of friend, faculty, or alumni who referred you"
                  className="w-full px-4 py-2.5 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
                />
              </div>

              <label className="flex items-start gap-3 p-4 rounded-2xl bg-[#FAF8FF] dark:bg-white/5 border border-[#EDE7FF] dark:border-white/10 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.dpdpConsentConfirmed}
                  onChange={(e) => setFormData((p) => ({ ...p, dpdpConsentConfirmed: e.target.checked }))}
                  className="mt-0.5 w-4 h-4 accent-[#D97724] shrink-0"
                />
                <span className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  I have read and consent to the{' '}
                  <Link href="/privacy-policy" target="_blank" className="underline font-semibold text-[#2E2A45] dark:text-amber-300">
                    Privacy Notice (DPDP Act, 2023)
                  </Link>
                  ,{' '}
                  <Link href="/terms-and-conditions" target="_blank" className="underline font-semibold text-[#2E2A45] dark:text-amber-300">
                    Terms &amp; Conditions
                  </Link>
                  , and{' '}
                  <Link href="/privacy-boundaries" target="_blank" className="underline font-semibold text-[#2E2A45] dark:text-amber-300">
                    Mentoring Boundaries
                  </Link>
                  . I understand Unfoldinn offers structured personal mentoring, not medical or clinical therapy.
                </span>
              </label>
            </div>
          )}

          {/* Navigation Footer */}
          <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-white/10">
            <button
              type="button"
              onClick={goBack}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors"
            >
              <ArrowLeft size={15} /> Back
            </button>

            {safeStepIdx < steps.length - 1 ? (
              <button
                type="button"
                onClick={goNext}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-[#2E2A45] hover:bg-[#3d375c] text-white text-sm font-semibold shadow-md transition-all"
              >
                Continue <ArrowRight size={16} />
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={handleComplete}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-gradient-to-r from-[#D97724] to-[#E07A28] hover:opacity-95 text-white text-sm font-bold shadow-lg transition-all disabled:opacity-60"
              >
                <ShieldCheck size={17} />
                {submitting
                  ? 'Saving...'
                  : targetDestination === '/book'
                  ? 'Finish & Start Conversation'
                  : 'Save & Go to Profile'}
              </button>
            )}
          </div>
        </div>
      </div>

      <AvatarCropperModal
        src={pendingAvatarSrc}
        onCancel={() => setPendingAvatarSrc(null)}
        onApply={(croppedWebp) => {
          setFormData((p) => ({ ...p, avatar: croppedWebp }));
          setPendingAvatarSrc(null);
        }}
      />
    </div>
  );
}

export default function OnboardingPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[70vh] flex items-center justify-center">
          <div className="w-8 h-8 border-2 border-[#2E2A45] border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <OnboardingContent />
    </Suspense>
  );
}
