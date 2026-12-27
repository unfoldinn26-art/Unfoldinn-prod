'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowRight,
  ArrowUpRight,
  ArrowLeft,
  Search,
  Sparkles,
  Quote,
  Share2,
  Check,
  X,
  MessageSquarePlus,
  Send
} from 'lucide-react';
import HoneypotField from '../../components/HoneypotField';
import Captcha from '../../components/Captcha';
import { submitTestimonial } from '../../lib/api';

function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

function VoicesPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const storyParam = searchParams.get('story');

  const [voices, setVoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all'); // 'all' | 'industry' | 'campus'
  const [activeIndex, setActiveIndex] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  // Share Your Story modal state
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [shareForm, setShareForm] = useState({ name: '', role: '', quote: '', _hp_website: '' });
  const [captchaToken, setCaptchaToken] = useState('');
  const shareCaptchaRef = useRef(null);
  const [shareSubmitting, setShareSubmitting] = useState(false);
  const [shareStatus, setShareStatus] = useState({ type: '', text: '' });

  useEffect(() => {
    let cancelled = false;
    fetch('/api/proxy/testimonials')
      .then((r) => {
        if (!r.ok) throw new Error('Could not load testimonials from database.');
        return r.json();
      })
      .then((json) => {
        if (!cancelled) {
          setVoices(Array.isArray(json?.data) ? json.data : []);
          setFetchError('');
        }
      })
      .catch((err) => {
        if (!cancelled) setFetchError(err.message || 'Failed to load stories.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Open reader modal automatically when ?story=<slug-or-id> is present
  useEffect(() => {
    if (!storyParam || voices.length === 0) return;
    const clean = storyParam.toLowerCase();
    const foundIdx = voices.findIndex(
      (v) =>
        String(v.id || v._id || '').toLowerCase() === clean ||
        slugify(v.name) === clean
    );
    if (foundIdx !== -1) {
      setActiveIndex(foundIdx);
    }
  }, [storyParam, voices]);

  const filteredVoices = voices.filter((v) => {
    const roleLower = String(v.role || '').toLowerCase();
    if (category === 'industry') {
      const isInd = /engineer|designer|founder|professional|godaddy|zopsmart|veriq|sde/i.test(roleLower);
      if (!isInd) return false;
    } else if (category === 'campus') {
      const isInd = /engineer|designer|founder|professional|godaddy|zopsmart|veriq|sde/i.test(roleLower);
      if (isInd) return false;
    }

    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      String(v.name || '').toLowerCase().includes(q) ||
      String(v.role || '').toLowerCase().includes(q) ||
      String(v.quote || '').toLowerCase().includes(q)
    );
  });

  const activeVoice = activeIndex !== null ? voices[activeIndex] : null;

  const openStory = (voice) => {
    const idx = voices.findIndex((v) => (v.id || v._id || v.name) === (voice.id || voice._id || voice.name));
    if (idx !== -1) {
      setActiveIndex(idx);
      router.replace(`/voices?story=${encodeURIComponent(slugify(voice.name))}`, { scroll: false });
    }
  };

  const closeStory = () => {
    setActiveIndex(null);
    router.replace('/voices', { scroll: false });
  };

  const closeShareModal = () => {
    setIsShareOpen(false);
    setCaptchaToken('');
    shareCaptchaRef.current?.reset();
  };

  useEffect(() => {
    if (!activeVoice && !isShareOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (isShareOpen) closeShareModal();
        else if (activeVoice) closeStory();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeVoice, isShareOpen]);

  const handleCopyLink = async (voice) => {
    const url = `${window.location.origin}/voices?story=${encodeURIComponent(slugify(voice.name))}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(voice.name);
      setTimeout(() => setCopiedId(null), 2000);
    } catch (_) {}
  };

  const handleShareSubmit = async (e) => {
    e.preventDefault();
    setShareStatus({ type: '', text: '' });
    if (!shareForm.name.trim() || !shareForm.quote.trim()) {
      setShareStatus({ type: 'error', text: 'Please enter your name and your reflection.' });
      return;
    }
    if (process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY && !captchaToken) {
      setShareStatus({ type: 'error', text: 'Please complete the "I am not a robot" verification before submitting.' });
      return;
    }
    setShareSubmitting(true);
    try {
      await submitTestimonial({ ...shareForm, captchaToken });
      setShareStatus({
        type: 'success',
        text: 'Thank you! Your story has been submitted for review and will appear once approved.'
      });
      setShareForm({ name: '', role: '', quote: '', _hp_website: '' });
      setCaptchaToken('');
      shareCaptchaRef.current?.reset();
    } catch (err) {
      setShareStatus({ type: 'error', text: err.message || 'Could not submit testimonial.' });
      setCaptchaToken('');
      shareCaptchaRef.current?.reset();
    } finally {
      setShareSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#FAF8FF] via-white to-[#FFF8F2] dark:from-[#0f0e17] dark:via-[#141221] dark:to-[#0f0e17] pb-20">
      {/* Hero Header */}
      <section className="relative overflow-hidden pt-28 sm:pt-36 pb-12 px-6 sm:px-10">
        <div className="mx-auto max-w-[1240px]">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="space-y-3 max-w-2xl">
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#EDE7FF] dark:bg-white/10 text-[#765c9c] dark:text-[#c7b1ea] text-xs font-bold uppercase tracking-wider">
                <Sparkles size={13} className="text-[#D97724]" /> Possibilities, not promises
              </span>
              <h1 className="font-wix-display text-4xl sm:text-5xl lg:text-6xl font-medium tracking-tight text-[#29253a] dark:text-white leading-[1.06]">
                Voices from students &amp; alumni.
              </h1>
              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                Unedited reflections from students, student leaders, and working professionals mentored by Deepak Sir — read every story in full.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setShareStatus({ type: '', text: '' });
                  setIsShareOpen(true);
                }}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#1B182C] text-[#29253a] dark:text-white text-sm font-semibold shadow-sm hover:border-[#D97724] transition-all"
              >
                <MessageSquarePlus size={16} className="text-[#D97724]" /> Share Your Story
              </button>
              <Link
                href="/book"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-[#2E2A45] hover:bg-[#3d375c] text-white text-sm font-semibold shadow-md transition-all"
              >
                Start a Conversation <ArrowRight size={16} />
              </Link>
            </div>
          </div>

          {/* Search & Filter Bar */}
          <div className="mt-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-3 rounded-2xl bg-white/90 dark:bg-[#1B182C]/90 border border-slate-200/80 dark:border-white/10 shadow-sm">
            <div className="relative flex-1">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, company, college, or keyword..."
                aria-label="Search student voices"
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-transparent text-sm text-slate-900 dark:text-white focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-1.5 px-1">
              {[
                { key: 'all', label: `All (${voices.length})` },
                { key: 'industry', label: 'Industry & Alumni' },
                { key: 'campus', label: 'Students & Leaders' }
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setCategory(tab.key)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
                    category === tab.key
                      ? 'bg-[#2E2A45] text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Full Stories Grid */}
      <section className="px-6 sm:px-10">
        <div className="mx-auto max-w-[1240px]">
          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="rounded-3xl bg-white dark:bg-[#1B182C] border border-slate-200/80 dark:border-white/10 overflow-hidden animate-pulse"
                >
                  <div className="aspect-[4/5] bg-slate-200 dark:bg-white/10" />
                  <div className="p-6 space-y-3">
                    <div className="h-4 bg-slate-200 dark:bg-white/10 rounded w-3/4" />
                    <div className="h-4 bg-slate-200 dark:bg-white/10 rounded w-full" />
                    <div className="h-4 bg-slate-200 dark:bg-white/10 rounded w-2/3" />
                  </div>
                </div>
              ))}
            </div>
          ) : fetchError ? (
            <div className="py-20 text-center space-y-3">
              <p className="text-base font-semibold text-rose-600 dark:text-rose-400">{fetchError}</p>
            </div>
          ) : filteredVoices.length === 0 ? (
            <div className="py-20 text-center space-y-3">
              <p className="text-base font-semibold text-slate-700 dark:text-slate-200">No stories matched your search.</p>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setCategory('all');
                }}
                className="text-xs font-semibold text-[#D97724] hover:underline"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredVoices.map((v) => {
                const isCopied = copiedId === v.name;
                return (
                  <article
                    key={v.id || v._id || v.name}
                    className="group flex flex-col rounded-3xl bg-white dark:bg-[#1B182C] border border-slate-200/80 dark:border-white/10 shadow-sm hover:shadow-xl transition-all duration-300 overflow-hidden"
                  >
                    {/* Fixed 4:5 Portrait Photo (or clean monogram fallback until uploaded) */}
                    <button
                      type="button"
                      onClick={() => openStory(v)}
                      className="relative w-full aspect-[4/5] overflow-hidden bg-[#29253a] text-left cursor-pointer"
                    >
                      {v.photoUrl ? (
                        <img
                          src={v.photoUrl}
                          alt={v.name}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#3a3354] via-[#29253a] to-[#1e1a2b]">
                          <span className="font-wix-display text-6xl font-semibold text-white/20">
                            {String(v.name || 'U').charAt(0)}
                          </span>
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-[#1E1B2E]/90 via-transparent to-transparent" />
                      <div className="absolute bottom-4 left-5 right-5 text-white">
                        <h2 className="font-wix-display text-xl font-semibold leading-tight">{v.name}</h2>
                        <p className="text-xs text-[#f6b47d] mt-1 line-clamp-1">{v.role || 'Unfoldinn Mentee'}</p>
                      </div>
                    </button>

                    {/* Full Unclipped Quote + Actions */}
                    <div className="flex-1 p-6 flex flex-col justify-between gap-4">
                      <div className="space-y-3">
                        <Quote size={18} className="text-[#D97724]/70" />
                        <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                          {v.quote}
                        </p>
                      </div>

                      <div className="pt-3 border-t border-slate-100 dark:border-white/10 flex items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => openStory(v)}
                          className="font-semibold text-[#2E2A45] dark:text-amber-300 hover:underline inline-flex items-center gap-1"
                        >
                          Focus view <ArrowUpRight size={13} />
                        </button>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleCopyLink(v)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300 hover:text-slate-900"
                          >
                            {isCopied ? <Check size={12} className="text-emerald-600" /> : <Share2 size={12} />}
                            {isCopied ? 'Copied' : 'Share'}
                          </button>
                          {v.postUrl && (
                            <a
                              href={v.postUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-[#D97724]/20 text-[#D97724] font-semibold"
                            >
                              Post <ArrowUpRight size={12} />
                            </a>
                          )}
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Story Focus Reader Modal */}
      {activeVoice && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={closeStory}
          role="dialog"
          aria-modal="true"
          aria-labelledby="voice-reader-title"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-3xl w-full max-h-[90vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#1B182C] border border-slate-200 dark:border-white/10 shadow-2xl grid md:grid-cols-12"
          >
            <div className="md:col-span-5 aspect-[4/5] md:aspect-auto bg-[#29253a] relative">
              {activeVoice.photoUrl ? (
                <img
                  src={activeVoice.photoUrl}
                  alt={activeVoice.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full min-h-[260px] items-center justify-center bg-gradient-to-br from-[#3a3354] via-[#29253a] to-[#1e1a2b]">
                  <span className="font-wix-display text-7xl font-semibold text-white/20">
                    {String(activeVoice.name || 'U').charAt(0)}
                  </span>
                </div>
              )}
            </div>

            <div className="md:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-6">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 id="voice-reader-title" className="font-wix-display text-2xl font-bold text-[#1E1B2E] dark:text-white">
                      {activeVoice.name}
                    </h3>
                    <p className="text-xs font-medium text-[#D97724] mt-0.5">
                      {activeVoice.role || 'Unfoldinn Mentee'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeStory}
                    className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-500"
                    aria-label="Close story reader"
                  >
                    <X size={18} />
                  </button>
                </div>

                <Quote size={20} className="text-[#D97724]" />
                <p className="text-sm sm:text-base text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                  {activeVoice.quote}
                </p>
              </div>

              <div className="pt-4 border-t border-slate-100 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openStory(voices[(activeIndex - 1 + voices.length) % voices.length])}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-white/15 text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    <ArrowLeft size={14} /> Prev
                  </button>
                  <button
                    type="button"
                    onClick={() => openStory(voices[(activeIndex + 1) % voices.length])}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-white/15 text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    Next <ArrowRight size={14} />
                  </button>
                </div>

                <Link
                  href="/book"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#D97724] text-white text-xs font-bold"
                >
                  Start a Conversation <ArrowRight size={14} />
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Share Your Story Modal */}
      {isShareOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={closeShareModal}
          role="dialog"
          aria-modal="true"
          aria-labelledby="share-story-title"
        >
          <form
            onSubmit={handleShareSubmit}
            onClick={(e) => e.stopPropagation()}
            className="max-w-md w-full max-h-[90vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#1B182C] border border-slate-200 dark:border-white/10 shadow-2xl p-6 sm:p-7 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 id="share-story-title" className="text-lg font-bold text-[#1E1B2E] dark:text-white">Share Your Unfoldinn Story</h3>
              <button
                type="button"
                onClick={closeShareModal}
                aria-label="Close share story dialog"
                className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-white/10"
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Your reflection helps other students feel less alone when taking their next step.
            </p>

            <HoneypotField
              value={shareForm._hp_website}
              onChange={(val) => setShareForm((p) => ({ ...p, _hp_website: val }))}
            />

            {shareStatus.text && (
              <div
                role={shareStatus.type === 'error' ? 'alert' : 'status'}
                className={`p-3 rounded-xl text-xs font-medium ${
                  shareStatus.type === 'success'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border border-rose-200'
                }`}
              >
                {shareStatus.text}
              </div>
            )}

            <div>
              <label htmlFor="share-story-name" className="sr-only">Your Full Name</label>
              <input
                id="share-story-name"
                type="text"
                required
                value={shareForm.name}
                onChange={(e) => setShareForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="Your Full Name *"
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="share-story-role" className="sr-only">College, Batch, or Role</label>
              <input
                id="share-story-role"
                type="text"
                value={shareForm.role}
                onChange={(e) => setShareForm((p) => ({ ...p, role: e.target.value }))}
                placeholder="College, Batch, or Role (e.g. B.Tech '24)"
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="share-story-quote" className="sr-only">Your Reflection</label>
              <textarea
                id="share-story-quote"
                required
                rows={4}
                value={shareForm.quote}
                onChange={(e) => setShareForm((p) => ({ ...p, quote: e.target.value }))}
                placeholder="What shifted for you through your conversations with Deepak Sir? *"
                className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm text-slate-900 dark:text-white"
              />
            </div>

            <Captcha
              ref={shareCaptchaRef}
              onVerify={setCaptchaToken}
              onExpired={() => setCaptchaToken('')}
            />

            <button
              type="submit"
              disabled={shareSubmitting}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-[#D97724] to-[#E07A28] text-white text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <Send size={15} /> {shareSubmitting ? 'Submitting...' : 'Submit Reflection'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

export default function VoicesPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[70vh] flex items-center justify-center">
          <div className="w-8 h-8 border-2 border-[#2E2A45] border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <VoicesPageContent />
    </Suspense>
  );
}
