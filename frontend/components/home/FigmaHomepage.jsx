'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowUpRight, CheckCircle2, ChevronDown, Compass, Sparkles, Star, Users, ChevronRight } from 'lucide-react';
import LogoIntroOverlay from './LogoIntroOverlay';
import BlurImage from '../ui/BlurImage';

// Authoritative Figma Smart Animate transitions extracted from get_interaction_context (1:3444)
const FIGMA_EASE_OUT_500 = { duration: 0.5, ease: [0.16, 1, 0.3, 1] };
const FIGMA_EASE_OUT_300 = { duration: 0.3, ease: [0.16, 1, 0.3, 1] };
const FIGMA_GENTLE_640 = { duration: 0.6388, ease: [0.22, 1, 0.36, 1] };
const FIGMA_GENTLE_1280 = { duration: 1.2776, ease: [0.22, 1, 0.36, 1] };
const FIGMA_GENTLE_SPRING = { type: 'spring', stiffness: 100, damping: 15, mass: 1 };
const FIGMA_SLOW_1250 = { duration: 1.2501, ease: [0.25, 0.9, 0.3, 1] };
const FIGMA_GENTLE_2555 = { duration: 2.5552, delay: 0.3, ease: [0.22, 1, 0.36, 1] };

const KEY_FEATURES = [
  {
    title: 'Personal Guidance',
    desc: 'A space to talk through your questions, understand your situation, and explore what matters to you.',
    iconOuter: '/icons/feature-guidance-outer.svg',
    iconOuterW: 28,
    iconOuterH: 29,
    iconInner: '/icons/feature-guidance-inner.svg',
    iconInnerW: 24,
    iconInnerH: 25,
  },
  {
    title: 'Wider Perspectives',
    desc: 'Look beyond familiar choices, discover new possibilities, and consider different ways forward.',
    iconOuter: '/icons/feature-perspectives-outer.svg',
    iconOuterW: 33,
    iconOuterH: 32,
    iconInner: '/icons/feature-perspectives-inner.svg',
    iconInnerW: 29,
    iconInnerH: 28,
  },
  {
    title: 'Meaningful Action',
    desc: 'Turn reflection into considered decisions and practical next steps that feel right for you.',
    iconOuter: '/icons/feature-action-outer.svg',
    iconOuterW: 27,
    iconOuterH: 27,
    iconInner: '/icons/feature-action-inner.svg',
    iconInnerW: 23,
    iconInnerH: 23,
  },
];

// Exact 2-column staggered Clarity Prompts from Figma Html -> Body (1:3446)
const CLARITY_COL_LEFT = [
  {
    id: 'left-1',
    title: 'Setbacks & changing direction',
    subtitle: 'The plan changed. What now?',
    topic: 'setbacks',
  },
  {
    id: 'left-2',
    title: 'Family expectations',
    subtitle: 'We care, but we don’t always agree.',
    topic: 'family',
  },
  {
    id: 'left-3',
    title: 'Something hard to explain',
    subtitle: 'I know something feels stuck.',
    topic: 'stuck',
  },
  {
    id: 'left-4',
    title: 'Confidence & self-understanding',
    subtitle: 'I doubt myself more than I would like.',
    topic: 'confidence',
  },
];

const CLARITY_COL_RIGHT = [
  {
    id: 'right-1',
    title: 'Exposure & opportunities',
    subtitle: 'I don’t know what is possible yet.',
    topic: 'exposure',
  },
  {
    id: 'right-2',
    title: 'Decisions & next steps',
    subtitle: 'Comparing paths and choosing my own.',
    topic: 'decisions',
  },
  {
    id: 'right-3',
    title: 'College to work',
    subtitle: 'What comes after education?',
    topic: 'transition',
  },
];

const PROCESS_STEPS = [
  {
    step: '01',
    title: 'Talk',
    desc: 'Begin with what’s on your mind.',
  },
  {
    step: '02',
    title: 'Understand',
    desc: 'Explore the concerns and influences behind it.',
  },
  {
    step: '03',
    title: 'Explore',
    desc: 'Consider different perspectives and possibilities.',
  },
  {
    step: '04',
    title: 'Choose',
    desc: 'Identify a realistic next step you are willing to own.',
  },
  {
    step: '05',
    title: 'Follow through',
    desc: 'Review progress when follow-up is part of the arrangement.',
  },
];

const OUTCOMES = [
  {
    num: '01',
    title: 'Clarity',
    desc: 'See what matters beneath the noise.',
    icon: Sparkles,
  },
  {
    num: '02',
    title: 'Confidence',
    desc: 'Trust your ability to move forward.',
    icon: Users,
  },
  {
    num: '03',
    title: 'Exposure',
    desc: 'Notice pathways you had not considered.',
    icon: Compass,
  },
  {
    num: '04',
    title: 'Action',
    desc: 'Turn reflection into a realistic next step.',
    icon: ChevronRight,
  },
  {
    num: '05',
    title: 'Ownership',
    desc: 'Make thoughtful choices that feel like yours.',
    icon: Sparkles,
  },
];

// Exact student carousel cards from Figma Frame 1015 / Component 1 (1:3056 / 1:3670)
const STUDENT_MARQUEE_CARDS = [
  {
    name: 'Jia Soni',
    meta: 'BBA 2022–2025 Batch',
    img: '/images/students/jia-soni.webp',
    quote: 'You built our character and prepared us for reality—not just exams.',
  },
  {
    name: 'Jaya Sodhani',
    meta: 'B.Des 2021–2025 Batch',
    img: '/images/students/jaya-sodhani.webp',
    quote: 'Conversations that helped me trust my own perspective when everything felt loud.',
  },
  {
    name: 'Aaditya Kakkar',
    meta: 'UX Designer at GoDaddy Inc',
    img: '/images/students/aaditya-kakkar.webp',
    quote: 'Learned how to think independently about craft, career, and life decisions.',
  },
  {
    name: 'Bismanpreet Singh',
    meta: 'BBA 2020–2023 Batch',
    img: '/images/students/bismanpreet-singh.webp',
    quote: 'You saw potential in me before I did and gave me the confidence to lead.',
  },
  {
    name: 'Rashi Gothwal',
    meta: 'Founder at SONICORE',
    img: '/images/students/rashi-gothwal.webp',
    quote: 'A calm space to ask real questions without being handed generic templates.',
  },
  {
    name: 'Vaibhav Khandelwal',
    meta: 'IIIT Hyderabad',
    img: '/images/students/vaibhav-khandelwal.webp',
    quote: 'Guidance that respects your curiosity and helps you own the next step.',
  },
];

const FAQS = [
  {
    q: 'How do I know if Unfoldinn mentoring is right for me?',
    a: 'If you are between 16 and 25 and navigating choices around studies, career direction, transitions, or self-doubt—and want a calm, honest conversation rather than generic advice—Unfoldinn is built for you.',
  },
  {
    q: 'What can I expect during my first mentoring session?',
    a: 'You do not need a prepared agenda. We begin with what is on your mind, unpack the context and expectations around it, and explore perspectives so you leave with clarity on your next step.',
  },
  {
    q: 'Are my mentoring sessions completely confidential?',
    a: 'Yes. Conversations are private and protected by clear professional boundaries, with explicit safeguarding and consent standards.',
  },
  {
    q: 'How long does it take to see clarity from a conversation?',
    a: 'Many young people leave their very first 1:1 conversation with a clearer framing of their options and one realistic action to test over the next 7 days.',
  },
  {
    q: 'Do you offer online or virtual mentoring sessions?',
    a: 'Yes. While Unfoldinn is rooted in Jaipur, 1:1 sessions are available online via Google Meet for students and families across India and globally.',
  },
];

function BrushUnderline({ className = '' }) {
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute -bottom-1.5 left-0 h-[12px] w-full -rotate-2 rounded-[24px] bg-[#f6b47d] opacity-65 ${className}`}
    />
  );
}

/**
 * Reusable Figma Primary CTA Link (node 1:3 -> ON_HOVER CHANGE_TO 1:10, SMART_ANIMATE 0.5s EASE_OUT)
 */
function FigmaPrimaryLink({ href, label, widthClass = 'w-full sm:w-auto sm:min-w-[235px]', reducedMotion = false }) {
  return (
    <motion.div
      whileHover={reducedMotion ? undefined : { scale: 1.025, y: -1.5 }}
      whileTap={reducedMotion ? undefined : { scale: 0.985 }}
      transition={FIGMA_EASE_OUT_500}
      className="w-full sm:inline-block sm:w-auto"
    >
      <Link
        href={href}
        className={`group inline-flex h-[48px] ${widthClass} items-center justify-center gap-3 rounded-[100px] bg-[#29253a] px-7 font-wix-text text-[14px] font-semibold leading-[21px] text-white shadow-[0_4px_14px_rgba(41,37,58,0.14)] transition-colors duration-500 hover:bg-[#38324f] dark:bg-[#f6b47d] dark:text-[#29253a] dark:hover:bg-[#ffd0a6]`}
      >
        <span>{label}</span>
        <span className="inline-flex h-[20px] w-[20px] items-center justify-center transition-transform duration-500 ease-out group-hover:translate-x-1">
          <img loading="lazy" decoding="async"
            src="/icons/arrow-right-circle-white.svg"
            alt=""
            width={20}
            height={20}
            aria-hidden="true"
            className="dark:invert"
          />
        </span>
      </Link>
    </motion.div>
  );
}

function ClarityPromptButton({ item, active, onActivate, reducedMotion }) {
  return (
    <motion.div
      whileHover={reducedMotion ? undefined : { y: -3, scale: 1.01 }}
      transition={FIGMA_GENTLE_1280}
      className="w-full sm:w-[326px]"
    >
      <Link
        href={`/book?topic=${item.topic}`}
        onMouseEnter={onActivate}
        className={`group relative flex min-h-[68px] sm:min-h-[84px] w-full items-center justify-between rounded-[15px] border px-4 py-3 sm:px-5 sm:py-4 transition-all duration-500 sm:h-[93px] sm:px-[29px] ${
          active
            ? 'border-[#e39a5d] bg-[linear-gradient(120deg,#ffffff_0%,#fffaf0_55%,rgba(255,231,154,0.42)_100%)] shadow-[0_12px_28px_-6px_rgba(227,154,93,0.18)] dark:border-[#f6b47d] dark:bg-[linear-gradient(120deg,#26203a_0%,#2d2438_58%,rgba(246,180,125,0.22)_100%)] dark:shadow-[0_12px_28px_-6px_rgba(0,0,0,0.45)]'
            : 'border-[#e5dfef] bg-white hover:border-[#e39a5d]/80 hover:bg-[linear-gradient(120deg,#ffffff_0%,#fffaf0_55%,rgba(255,231,154,0.38)_100%)] dark:border-[#4b4268] dark:bg-[#1d192b] dark:hover:border-[#f6b47d]/70 dark:hover:bg-[linear-gradient(120deg,#241f36_0%,#2b2338_58%,rgba(246,180,125,0.18)_100%)]'
        }`}
      >
        <div className="pr-3">
          <div className="font-wix-display text-[15px] font-semibold leading-[19px] text-[#29253a] dark:text-white">
            {item.title}
          </div>
          <div className="mt-1.5 font-wix-text text-[11px] leading-[14.85px] text-[#686579] dark:text-[#c9c3d5]">
            {item.subtitle}
          </div>
        </div>
        <span className="inline-flex h-[24px] w-[24px] shrink-0 rotate-180 -scale-y-100 items-center justify-center transition-transform duration-500 group-hover:translate-x-1">
          <img loading="lazy" decoding="async"
            src="/icons/arrow-left-circle.svg"
            alt=""
            width={24}
            height={24}
            aria-hidden="true"
            className="dark:invert"
          />
        </span>
      </Link>
    </motion.div>
  );
}

export default function FigmaHomepage() {
  const prefersReducedMotion = useReducedMotion();
  const rm = Boolean(prefersReducedMotion);

  const [heroCollageHovered, setHeroCollageHovered] = useState(false);
  const [heroCollageExpanded, setHeroCollageExpanded] = useState(false);
  const [bentoExpanded, setBentoExpanded] = useState(false);
  const [selectedClarity, setSelectedClarity] = useState('left-1');
  const [clarityCollageHovered, setClarityCollageHovered] = useState(false);
  const [pillsSettled, setPillsSettled] = useState(false);
  const [activeProcessStep, setActiveProcessStep] = useState(0);
  const [processHovered, setProcessHovered] = useState(false);
  const [marqueePaused, setMarqueePaused] = useState(false);
  const [testimonials, setTestimonials] = useState(STUDENT_MARQUEE_CARDS);
  const [openFaq, setOpenFaq] = useState(0);
  const [scrollVideoRef, setScrollVideoRef] = useState(null);
  const [scrollVideoSectionRef, setScrollVideoSectionRef] = useState(null);

  // HyperFrames 60fps lerp scroll-scrubbed video playback (paired with all-keyframe MP4)
  useEffect(() => {
    const video = scrollVideoRef;
    const section = scrollVideoSectionRef;
    if (!video || !section || rm) return;

    let rafId = null;
    let targetTime = 0;
    let currentSmoothTime = 0;

    const computeTarget = () => {
      if (!video.duration || Number.isNaN(video.duration)) return;
      const rect = section.getBoundingClientRect();
      const vh = window.innerHeight || 800;
      const totalTravel = vh + rect.height;
      const rawProgress = (vh - rect.top) / Math.max(totalTravel, 1);
      const progress = Math.max(0, Math.min(1, rawProgress));
      targetTime = progress * video.duration;
    };

    const tick = () => {
      if (video.duration && !Number.isNaN(video.duration)) {
        const diff = targetTime - currentSmoothTime;
        if (Math.abs(diff) > 0.004) {
          currentSmoothTime += diff * 0.16;
          video.currentTime = currentSmoothTime;
          rafId = window.requestAnimationFrame(tick);
          return;
        }
      }
      rafId = null;
    };

    const onScroll = () => {
      computeTarget();
      if (rafId === null) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    video.pause();
    computeTarget();
    currentSmoothTime = targetTime;
    window.addEventListener('scroll', onScroll, { passive: true });
    video.addEventListener('loadedmetadata', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      video.removeEventListener('loadedmetadata', onScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [scrollVideoRef, scrollVideoSectionRef, rm]);

  // Load admin-managed testimonials (photo, quote, post link) with curated fallback
  useEffect(() => {
    const apiBase = '/api/proxy';
    let cancelled = false;
    fetch(`${apiBase}/testimonials`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (cancelled || !json?.data?.length) return;
        const mapped = json.data
          .filter((t) => t.name && t.quote)
          .map((t, idx) => ({
            name: t.name,
            meta: t.role || 'Unfoldinn Mentee',
            img:
              t.photoUrl ||
              STUDENT_MARQUEE_CARDS[idx % STUDENT_MARQUEE_CARDS.length].img,
            quote: t.quote,
            postUrl: t.postUrl || '',
          }));
        if (mapped.length > 0) setTestimonials(mapped);
      })
      .catch(() => {
        // Keep curated marquee cards when API is unavailable
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Figma Hero Collage Smart Animate loop:
  // ON_HOVER -> Variant2 (1:79, GENTLE 1.278s) -> AFTER_DELAY 1ms -> Default (1:18, GENTLE 1.278s)
  useEffect(() => {
    if (rm || !heroCollageHovered) {
      setHeroCollageExpanded(false);
      return;
    }

    let cancelled = false;
    let timerId = null;

    const runCycle = (expand) => {
      if (cancelled) return;
      setHeroCollageExpanded(expand);
      timerId = setTimeout(() => {
        runCycle(!expand);
      }, 1280);
    };

    runCycle(true);

    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [heroCollageHovered, rm]);

  // Figma AFTER_DELAY 0.3s -> CHANGE_TO 1:363 (2.555s GENTLE) for Perspective thought pills
  useEffect(() => {
    if (rm) {
      setPillsSettled(true);
      setBentoExpanded(true);
      return;
    }
    const timer = setTimeout(() => setPillsSettled(true), 300);
    return () => clearTimeout(timer);
  }, [rm]);

  // Subtle step progression on Process timeline when not actively hovered
  useEffect(() => {
    if (rm || processHovered) return;
    const interval = setInterval(() => {
      setActiveProcessStep((prev) => (prev + 1) % PROCESS_STEPS.length);
    }, 3200);
    return () => clearInterval(interval);
  }, [rm, processHovered]);

  return (
    <>
      <LogoIntroOverlay />
      <div className="w-full overflow-x-clip bg-white text-[#29253a] dark:bg-[#14111e] dark:text-[#faf8ff]">
        {/* =====================================================================
            1. HERO SECTION (Figma 1:3445 / 1:19 — 1240x628 rounded-[36px])
           ===================================================================== */}
        <section className="px-3 pt-20 pb-4 sm:px-6 sm:pt-24 sm:pb-8 md:px-10 md:pt-[100px]">
          <div
            data-node-id="1:19"
            className="relative mx-auto max-w-[1240px] overflow-hidden rounded-[36px] px-6 py-12 sm:px-10 lg:min-h-[628px] lg:px-[60px] lg:py-[52px]"
            style={{
              backgroundImage:
                'radial-gradient(420px 360px at 85% 12%, rgba(255, 231, 154, 0.85) 0%, rgba(255, 231, 154, 0) 72%), linear-gradient(153.14deg, rgb(238, 230, 255) 0%, rgb(245, 233, 242) 62%, rgb(248, 209, 173) 100%)',
            }}
          >
            {/* Figma ambient decorative orbs & subtle dot-grid texture */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -left-[35px] bottom-[55px] h-[110px] w-[110px] rounded-full bg-[#f6b47d]/45 blur-[1px]"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-[8px] left-[48%] h-[60px] w-[60px] rounded-full bg-white/60 blur-[1px]"
            />
            <img loading="lazy" decoding="async"
              src="/images/hero/hero-dot-grid.webp"
              alt=""
              width={150}
              height={150}
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 h-[150px] w-[150px] object-cover opacity-20"
            />
            {/* Right-side Figma dashed orbital path vector (1:52) */}
            <img loading="lazy" decoding="async"
              src="/icons/hero-orbital-path.svg"
              alt=""
              width={543}
              height={550}
              aria-hidden="true"
              className="pointer-events-none absolute top-[33px] right-[44px] hidden lg:block"
            />

            <div className="relative grid grid-cols-1 items-center gap-7 lg:grid-cols-12 lg:gap-12">
              {/* Left Copy Column (on mobile: second; on desktop: first) */}
              <motion.div
                initial={rm ? false : { opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={FIGMA_EASE_OUT_500}
                className="order-2 lg:order-1 lg:col-span-6"
              >
                <div className="inline-flex items-center gap-[8px]">
                  <span className="h-[7px] w-[7px] rounded-full bg-[#f6b47d]" />
                  <span className="font-wix-text text-[11px] font-bold uppercase leading-[16.5px] tracking-[1.32px] text-[#29253a]">
                    Personal mentoring &middot; Ages 16&ndash;25 &middot; Jaipur
                  </span>
                </div>

                <h1 className="mt-[26px] max-w-[577px] font-wix-display text-[2.5rem] font-medium leading-[1.18] tracking-[-0.05em] text-[#29253a] sm:text-[3.35rem] lg:text-[60px] lg:leading-[77.22px] lg:tracking-[-3.12px]">
                  You don&rsquo;t have to
                  <br className="hidden sm:inline" /> figure it all out
                  <br className="hidden sm:inline" />{' '}
                  <span className="relative inline-block">
                    <span className="relative z-10">alone.</span>
                    <BrushUnderline />
                  </span>
                </h1>

                <p className="mt-6 max-w-[552px] font-wix-text text-[17px] leading-[1.5] text-[#686579] sm:text-[18px]">
                  Sometimes, the right conversation can help you understand what&rsquo;s on your
                  mind, explore possibilities and find your next step.
                </p>

                <div className="mt-8 flex flex-col items-stretch gap-3.5 sm:mt-9 sm:flex-row sm:flex-wrap sm:items-center sm:gap-[23px]">
                  <FigmaPrimaryLink href="/book" label="Start a conversation" reducedMotion={rm} />

                  <motion.div
                    whileHover={rm ? undefined : { scale: 1.02, y: -1 }}
                    transition={FIGMA_EASE_OUT_500}
                    className="w-full sm:w-auto"
                  >
                    <a
                      href="#approach"
                      className="group inline-flex h-[48px] w-full items-center justify-center gap-3 rounded-[100px] border border-[#e5dfef] bg-white/75 px-7 font-wix-text text-[14px] font-semibold leading-[21px] text-[#29253a] backdrop-blur-sm transition-colors hover:bg-white sm:w-auto sm:min-w-[235px]"
                    >
                      <span>Explore Unfoldinn</span>
                      <span className="inline-flex h-[20px] w-[20px] items-center justify-center transition-transform duration-500 group-hover:translate-x-1">
                        <img loading="lazy" decoding="async"
                          src="/icons/arrow-right-circle-dark.svg"
                          alt=""
                          width={20}
                          height={20}
                          aria-hidden="true"
                        />
                      </span>
                    </a>
                  </motion.div>
                </div>

                <div className="relative mt-9 flex items-center gap-3.5">
                  <span className="inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-[#ffe79a] text-[#29253a]">
                    <Compass className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                  </span>
                  <span className="font-wix-text text-[12px] leading-[20.4px] text-[#686579]">
                    You can begin with a question&mdash;even if you don&rsquo;t have all the words
                    yet.
                  </span>
                </div>
              </motion.div>

              {/* Right 4-Panel Asymmetric Geometric Photo Collage (Figma 1:3445 -> 1:79 Variant2 boomerang) */}
              <div className="order-1 px-2 sm:px-0 lg:order-2 lg:col-span-6">
                <motion.div
                  onMouseEnter={() => setHeroCollageHovered(true)}
                  onMouseLeave={() => setHeroCollageHovered(false)}
                  initial={rm ? false : { opacity: 0, scale: 0.97 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={FIGMA_GENTLE_1280}
                  className="relative mx-auto w-full max-w-[460px]"
                >
                  {/* Asymmetric 2-Row Collage matching exact Figma proportions, grouped ribbons & corner radii */}
                  <div className="relative space-y-4">
                    {/* Top Row: Group 13 (Panel 1 + Lavender Ribbon) & Panel 2 */}
                    <div className="grid grid-cols-12 gap-4">
                      {/* Group 13: Top-Left Panel + Muted Lavender Ribbon Accent */}
                      <motion.div
                        animate={
                          !rm && heroCollageExpanded
                            ? { x: -16, y: -14, scale: 0.95 }
                            : { x: 0, y: 0, scale: 1 }
                        }
                        transition={FIGMA_GENTLE_SPRING}
                        className="relative col-span-7 aspect-square"
                      >
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute -top-2.5 -left-2.5 h-[96px] w-[96px] rounded-tl-[52px] bg-[#9692af] sm:-top-3 sm:-left-3 sm:h-[148px] sm:w-[148px] sm:rounded-tl-[74px]"
                        />
                        <div className="relative h-full w-full overflow-hidden rounded-tl-[48px] rounded-tr-[10px] rounded-br-[10px] rounded-bl-[10px] bg-[#f1f5f9] shadow-sm sm:rounded-tl-[67px]">
                          <BlurImage
                            loading="eager"
                            fetchPriority="high"
                            src="/images/hero/hero-collage-1.webp"
                            alt="Mentoring conversation with young people"
                            wrapperClassName="h-full w-full"
                            className="h-full w-full object-cover object-[72%_18%]"
                          />
                        </div>
                      </motion.div>

                      {/* Panel 2: Top-Right Image */}
                      <motion.div
                        animate={
                          !rm && heroCollageExpanded
                            ? { x: 16, y: -12, scale: 0.93 }
                            : { x: 0, y: 0, scale: 1 }
                        }
                        transition={FIGMA_GENTLE_SPRING}
                        className="col-span-5 overflow-hidden rounded-tl-[10px] rounded-tr-[48px] rounded-br-[10px] rounded-bl-[10px] bg-[#f1f5f9] shadow-sm sm:rounded-tr-[67px]"
                      >
                        <BlurImage
                          loading="eager"
                          fetchPriority="high"
                          src="/images/hero/hero-collage-2.webp"
                          alt="Reflective student thinking outdoors"
                          wrapperClassName="h-full w-full"
                          className="h-full w-full object-cover object-top"
                        />
                      </motion.div>
                    </div>

                    {/* Bottom Row: Group 14 (Panel 3) & Group 15 (Panel 4 + Deep Plum Ribbon) */}
                    <div className="grid grid-cols-12 gap-4">
                      {/* Group 14: Bottom-Left Image */}
                      <motion.div
                        animate={
                          !rm && heroCollageExpanded
                            ? { x: -16, y: 14, scale: 0.93 }
                            : { x: 0, y: 0, scale: 1 }
                        }
                        transition={FIGMA_GENTLE_SPRING}
                        className="relative col-span-5 aspect-square overflow-hidden rounded-tl-[10px] rounded-tr-[10px] rounded-br-[10px] rounded-bl-[34px] bg-[#f1f5f9] shadow-sm"
                      >
                        <BlurImage
                          loading="eager"
                          src="/images/hero/hero-collage-3.webp"
                          alt="Students discussing ideas around table"
                          wrapperClassName="h-full w-full"
                          className="h-full w-full object-cover object-top"
                        />
                        <img
                          loading="eager"
                          decoding="async"
                          src="/icons/sparkle-star.svg"
                          alt=""
                          width={36}
                          height={36}
                          aria-hidden="true"
                          className="pointer-events-none absolute bottom-1 left-0"
                        />
                      </motion.div>

                      {/* Group 15: Bottom-Right Panel + Deep Plum Ribbon Accent */}
                      <motion.div
                        animate={
                          !rm && heroCollageExpanded
                            ? { x: 16, y: 14, scale: 0.95 }
                            : { x: 0, y: 0, scale: 1 }
                        }
                        transition={FIGMA_GENTLE_SPRING}
                        className="relative col-span-7"
                      >
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute -right-2.5 -bottom-2.5 h-[104px] w-[104px] rounded-br-[52px] bg-[#29253a] sm:-right-3.5 sm:-bottom-3 sm:h-[161px] sm:w-[161px] sm:rounded-br-[74px]"
                        />
                        <div className="relative h-full w-full overflow-hidden rounded-tl-[10px] rounded-tr-[10px] rounded-br-[44px] rounded-bl-[10px] bg-[#f1f5f9] shadow-sm sm:rounded-br-[60.5px]">
                          <BlurImage
                            loading="eager"
                            src="/images/hero/hero-collage-4.webp"
                            alt="Two students listening attentively"
                            wrapperClassName="h-full w-full sm:min-h-[168px]"
                            className="h-full w-full object-cover sm:min-h-[168px]"
                          />
                        </div>
                      </motion.div>
                    </div>
                  </div>

                  {/* Triple Sparkle Cluster Bottom-Left (Figma 1:73 continuous gentle float) */}
                  <motion.div
                    aria-hidden="true"
                    animate={rm ? undefined : { y: [0, -5, 0], rotate: [0, 3, 0] }}
                    transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
                    className="pointer-events-none absolute -bottom-4 -left-7 flex items-end"
                  >
                    <img loading="lazy" decoding="async" src="/icons/sparkle-star.svg" alt="" width={40} height={40} />
                    <img loading="lazy" decoding="async"
                      src="/icons/sparkle-star.svg"
                      alt=""
                      width={17}
                      height={17}
                      className="-mt-6 -ml-10 opacity-85"
                    />
                    <img loading="lazy" decoding="async"
                      src="/icons/sparkle-star.svg"
                      alt=""
                      width={12}
                      height={12}
                      className="ml-6 mb-1 opacity-75"
                    />
                  </motion.div>
                </motion.div>
              </div>
            </div>
          </div>
        </section>

        {/* =====================================================================
            2. KEY FEATURES + 5-CARD ANIMATED BENTO GRID (Figma 1:3563 -> 1:2829)
               MOUSE_ENTER / whileInView -> CHANGE_TO 1:919 (SLOW 1.25s)
           ===================================================================== */}
        <motion.section
          id="approach"
          onViewportEnter={() => setBentoExpanded(true)}
          onMouseEnter={() => setBentoExpanded(true)}
          viewport={{ once: true, amount: 0.25 }}
          className="mx-auto max-w-[1176px] px-6 pt-8 pb-10 sm:px-8 sm:pt-12 sm:pb-14 lg:px-0"
        >
          {/* KeyFeaturesRow (Figma 1:856) */}
          <div className="grid grid-cols-1 gap-8 md:grid-cols-3 md:gap-12">
            {KEY_FEATURES.map((feat) => (
              <div key={feat.title} className="flex items-start gap-3.5">
                <div className="relative mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#e5dfef] bg-[#f5f0ff]/90 dark:border-[#4b4268] dark:bg-[#26203a]">
                  <img
                    loading="lazy"
                    decoding="async"
                    src={feat.iconInner}
                    alt=""
                    width={feat.iconInnerW}
                    height={feat.iconInnerH}
                    aria-hidden="true"
                    className="relative"
                  />
                </div>
                <div>
                  <h2 className="font-wix-display text-[20px] font-bold leading-[28px] text-[#0f172a] dark:text-white">
                    {feat.title}
                  </h2>
                  <p className="mt-2.5 font-wix-display text-[14px] leading-[22.75px] text-[#64748b] dark:text-[#b4acc6]">
                    {feat.desc}
                  </p>
                </div>
              </div>
            ))}
          </div>

          {/* BentoShowcaseGrid: 5 columns (279 | 179.3 | 179.3 | 179.3 | 279, gap 20px, h=226px) */}
          <div className="mt-10 grid grid-cols-2 items-center gap-3.5 sm:gap-[20px] lg:grid-cols-[279px_179.33px_179.33px_179.33px_279px]">
            {/* Bento Card 1: Dark Slate Card (279x226) */}
            <div className="col-span-2 flex min-h-[210px] flex-col justify-between rounded-[26px] bg-[#29253a] p-6 text-white shadow-[0_10px_15px_-3px_rgba(0,0,0,0.1),0_4px_6px_-4px_rgba(0,0,0,0.1)] sm:h-[226px] sm:p-[27px] lg:col-span-1">
              <div>
                <p className="font-wix-display text-[11px] font-semibold uppercase leading-[16.5px] tracking-[0.55px] text-[#94a3b8]">
                  THE GUIDANCE APPROACH
                </p>
                <h3 className="mt-1.5 font-wix-display text-[24px] font-bold leading-[33px] tracking-[-0.6px] text-white">
                  Discover Your Own Way Forward
                </h3>
                <p className="mt-2 font-wix-display text-[10px] leading-[1.45] text-[#94a3b8]">
                  Understand yourself. Explore possibilities. Make thoughtful choices.
                </p>
              </div>
              <Link
                href="/how-it-works"
                className="group inline-flex h-[33px] w-[145px] items-center justify-center gap-2 rounded-full border border-[#e5dfef] bg-[#f1e6ff] font-wix-text text-[10px] font-semibold text-[#29253a] transition-transform duration-300 hover:scale-[1.03]"
              >
                <span>Explore Approach</span>
                <img loading="lazy" decoding="async"
                  src="/icons/arrow-right-circle-bento.svg"
                  alt=""
                  width={14}
                  height={14}
                  aria-hidden="true"
                  className="transition-transform group-hover:translate-x-0.5"
                />
              </Link>
            </div>

            {/* Bento Card 2: Two Stacked Mini Photos (starts compact 71px -> expands to 226px via SLOW 1.25s) */}
            <div className="flex h-[196px] w-full items-center justify-center sm:h-[226px]">
              <motion.div
                initial={false}
                animate={
                  bentoExpanded
                    ? { height: '100%', width: '100%' }
                    : { height: 72, width: '48%' }
                }
                transition={FIGMA_SLOW_1250}
                className="flex flex-col justify-between gap-3 sm:gap-[16px]"
              >
                <div className="flex-1 overflow-hidden rounded-[18px] bg-[#f1f5f9] shadow-sm">
                  <img loading="lazy" decoding="async"
                    src="/images/approach/approach-1.webp"
                    alt="Students sharing perspectives"
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="flex-1 overflow-hidden rounded-[18px] bg-[#f1f5f9] shadow-sm">
                  <img loading="lazy" decoding="async"
                    src="/images/approach/approach-2.webp"
                    alt="Group mentoring table"
                    className="h-full w-full object-cover"
                  />
                </div>
              </motion.div>
            </div>

            {/* Bento Card 3: Solo Portrait Card (starts compact 71px -> expands to 226px via SLOW 1.25s) */}
            <div className="flex h-[196px] w-full items-center justify-center sm:h-[226px]">
              <motion.div
                initial={false}
                animate={
                  bentoExpanded
                    ? { height: '100%', width: '100%', borderRadius: 24 }
                    : { height: 72, width: '48%', borderRadius: 10 }
                }
                transition={FIGMA_SLOW_1250}
                className="overflow-hidden bg-[#f1f5f9] shadow-sm"
              >
                <img loading="lazy" decoding="async"
                  src="/images/approach/approach-3.webp"
                  alt="One-to-one student reflection"
                  className="h-full w-full object-cover"
                />
              </motion.div>
            </div>

            {/* Bento Card 4: One-to-one Personal Typography Card (179x226) */}
            <div className="flex h-[196px] w-full flex-col justify-between rounded-[22px] border border-[#f1f5f9] bg-[#f4f6f8] p-4 shadow-[0_1px_2px_rgba(0,0,0,0.05)] sm:h-[226px] sm:rounded-[26px] sm:p-[24px] dark:border-[#342d49] dark:bg-[#1d192b]">
              <p className="pt-1 font-wix-display text-[13px] font-semibold leading-[18px] text-[#1e293b] sm:pt-2 sm:text-[14px] sm:leading-[20px] dark:text-[#ddd6eb]">
                One-to-one
              </p>
              <p className="font-wix-display text-[26px] font-extrabold leading-[32px] tracking-[-0.8px] text-[#0f172a] sm:text-[32px] sm:leading-[42px] sm:tracking-[-1.2px] dark:text-white">
                Personal
              </p>
              <p className="font-wix-display text-[11px] leading-[1.45] text-[#5a635b] sm:leading-[1.5] dark:text-[#b4acc6]">
                Guidance shaped around your questions and circumstances.
              </p>
            </div>

            {/* Bento Card 5: Wide Mentoring Group Photo (starts compact 85px -> expands to 226px via SLOW 1.25s) */}
            <div className="flex h-[196px] w-full items-center justify-center sm:col-span-2 sm:h-[226px] lg:col-span-1">
              <motion.div
                initial={false}
                animate={
                  bentoExpanded
                    ? { height: '100%', width: '100%', borderRadius: 24 }
                    : { height: 85, width: '45%', borderRadius: 12 }
                }
                transition={FIGMA_SLOW_1250}
                className="overflow-hidden border border-[#e2e8f0] bg-[#f8fafc] shadow-sm"
              >
                <img loading="lazy" decoding="async"
                  src="/images/approach/approach-4.webp"
                  alt="Warm group conversation"
                  className="h-full w-full object-cover"
                />
              </motion.div>
            </div>
          </div>
        </motion.section>

        {/* =====================================================================
            3. WHEN THE WAY FORWARD FEELS UNCERTAIN (Figma TopSection 1:3564)
               ON_HOVER -> CHANGE_TO 1:985 / 1:990 (GENTLE 0.64s)
           ===================================================================== */}
        <motion.section
          initial={rm ? false : { opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.12 }}
          transition={FIGMA_EASE_OUT_500}
          className="relative mx-auto max-w-[1280px] px-6 py-10 sm:px-10 sm:py-16 lg:px-[80px]"
        >
          <div className="relative flex flex-wrap items-center justify-between gap-6">
            {/* Thin left decorative lime horizontal line (Figma 1:3569) */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-[28px] -left-[80px] hidden h-[1.5px] w-[80px] bg-[#d4e89b] lg:block"
            />

            <h2 className="max-w-[1015px] font-wix-display text-[2.25rem] font-medium leading-[1.06] tracking-[-0.04em] text-[#29253a] sm:text-[3.25rem] lg:text-[60px] lg:leading-[62.4px] lg:tracking-[-2.4px] dark:text-white">
              When the way forward feels{' '}
              <span className="relative inline-block">
                <span className="relative z-10">uncertain.</span>
                <BrushUnderline />
              </span>
            </h2>

            {/* Overlapping Geometric Squares Accent (Figma 1:3571: 36x36 each) */}
            <div aria-hidden="true" className="relative hidden h-[64px] w-[64px] shrink-0 sm:block">
              <div className="absolute top-0 right-0 h-[36px] w-[36px] rounded-[3px] bg-[#ffe79a]" />
              <div className="absolute bottom-0 left-0 h-[36px] w-[36px] rounded-[3px] bg-[#f3e8f6]" />
            </div>
          </div>

          <div className="mt-11 grid grid-cols-1 items-center gap-8 lg:grid-cols-[448px_1fr_256px]">
            {/* Left Grayscale Photo -> Hover Smart Animate (GENTLE 0.64s) */}
            <motion.div
              whileHover={rm ? undefined : { scale: 1.015 }}
              transition={FIGMA_GENTLE_640}
              className="group h-[210px] sm:h-[320px] overflow-hidden rounded-[16px] border border-[#f5f5f5] bg-[#f5f5f5] shadow-[0_1px_2px_rgba(0,0,0,0.05)] sm:h-[352px]"
            >
              <BlurImage
                src="/images/uncertain/uncertain-left.webp"
                alt="Young person looking out over the city"
                wrapperClassName="h-full w-full"
                className="h-full w-full object-cover object-bottom grayscale transition-all duration-700 group-hover:scale-105 group-hover:grayscale-0"
              />
            </motion.div>

            {/* Middle Explanatory Paragraph + Circular Stamp Arrow Button */}
            <div className="mx-auto flex max-w-[320px] flex-col items-center lg:items-start">
              <p className="font-wix-text text-[13.5px] leading-[21.94px] text-[#5a635b] dark:text-[#c9c3d5]">
                Life doesn&apos;t always follow a straight path. Changing plans, unfamiliar
                choices, and expectations can leave you wondering what comes next. Sometimes,
                exploring a different perspective can help you see possibilities you hadn&apos;t
                considered.
              </p>

              <div className="mt-10 flex w-full justify-center">
                <motion.div
                  whileHover={rm ? undefined : { scale: 1.08, rotate: 12 }}
                  transition={FIGMA_EASE_OUT_500}
                >
                  <Link
                    href="/book"
                    aria-label="Start a conversation"
                    className="inline-flex h-[48px] w-[48px] items-center justify-center rounded-full bg-[#29253a] shadow-sm transition-colors hover:bg-[#3b3553] dark:bg-[#f6b47d]"
                  >
                    <img loading="lazy" decoding="async"
                      src="/icons/arrow-up-right-white.svg"
                      alt=""
                      width={20}
                      height={20}
                      aria-hidden="true"
                      className="dark:invert"
                    />
                  </Link>
                </motion.div>
              </div>
            </div>

            {/* Right Secondary Grayscale Photo (256x197) -> Hover Smart Animate (GENTLE 0.64s) */}
            <motion.div
              whileHover={rm ? undefined : { scale: 1.02 }}
              transition={FIGMA_GENTLE_640}
              className="group mx-auto hidden lg:block h-[197px] w-full max-w-[256px] overflow-hidden rounded-[16px] border border-[#f5f5f5] bg-[#f5f5f5] shadow-[0_1px_2px_rgba(0,0,0,0.05)]"
            >
              <BlurImage
                src="/images/uncertain/uncertain-right.webp"
                alt="Students reviewing choices together"
                wrapperClassName="h-full w-full"
                className="h-full w-full object-cover grayscale transition-all duration-700 group-hover:scale-105 group-hover:grayscale-0"
              />
            </motion.div>
          </div>
        </motion.section>

        {/* =====================================================================
            4. WHAT WOULD YOU LIKE CLARITY ON? (Figma Html -> Body 1:3446)
               7 Prompt Cards (ON_HOVER GENTLE 1.28s) + 6-Card Floating Collage (MOUSE_ENTER GENTLE 1.28s)
           ===================================================================== */}
        <motion.section
          initial={rm ? false : { opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.12 }}
          transition={FIGMA_EASE_OUT_500}
          className="mx-auto max-w-[1280px] px-6 py-10 sm:px-10 sm:py-16 lg:px-[72px]"
        >
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
            <div className="max-w-[754px]">
              <p className="font-wix-text text-[11px] font-bold uppercase leading-[16.5px] tracking-[1.32px] text-[#765c9c] dark:text-[#c7b1ea]">
                Start where you are
              </p>
              <h2 className="mt-3.5 font-wix-display text-[2.25rem] font-medium leading-[1.06] tracking-[-0.04em] text-[#29253a] sm:text-[3.25rem] lg:text-[60px] lg:leading-[62.4px] lg:tracking-[-2.4px] dark:text-white">
                What would you like{' '}
                <span className="relative inline-block">
                  <span className="relative z-10">clarity</span>
                  <BrushUnderline />
                </span>
                <br className="hidden sm:inline" /> on?
              </h2>
            </div>

            <p className="max-w-[380px] font-wix-text text-[16px] leading-[27.2px] text-[#686579] dark:text-[#c9c3d5]">
              There is no right way to begin. Choose what feels closest to what is on your mind.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 items-start gap-12 xl:grid-cols-[672px_1fr]">
            {/* Left 2-Column Prompt Stack (4 left + 3 right, gap-x 20px, gap-y 30px) */}
            <div className="flex flex-col gap-[20px] sm:flex-row sm:items-start">
              <div className="flex flex-col gap-[24px] sm:gap-[30px]">
                {CLARITY_COL_LEFT.map((item) => (
                  <ClarityPromptButton
                    key={item.id}
                    item={item}
                    active={selectedClarity === item.id}
                    onActivate={() => setSelectedClarity(item.id)}
                    reducedMotion={rm}
                  />
                ))}
              </div>
              <div className="flex flex-col gap-[24px] sm:gap-[30px]">
                {CLARITY_COL_RIGHT.map((item) => (
                  <ClarityPromptButton
                    key={item.id}
                    item={item}
                    active={selectedClarity === item.id}
                    onActivate={() => setSelectedClarity(item.id)}
                    reducedMotion={rm}
                  />
                ))}
              </div>
            </div>

            {/* Right 6-Card Floating Illustration Collage (Figma 1:288 -> MOUSE_ENTER CHANGE_TO 1:310, GENTLE 1.28s) */}
            <motion.div
              onMouseEnter={() => setClarityCollageHovered(true)}
              onMouseLeave={() => setClarityCollageHovered(false)}
              className="relative hidden sm:block mx-auto h-[420px] w-full max-w-[340px] sm:h-[502px] sm:max-w-[460px]"
            >
              {/* Center Warm Gradient Backdrop Card (1:290) */}
              <div
                className="absolute top-[45px] right-[10%] left-[22%] h-[320px] rounded-[26px] border-[3.24px] border-white shadow-[0_16px_20px_-4px_rgba(0,0,0,0.1)] sm:top-[55px] sm:left-[24%] sm:h-[388px]"
                style={{
                  backgroundImage:
                    'radial-gradient(140px 140px at 85% 12%, rgba(255,231,154,0.88) 0%, rgba(255,231,154,0) 70%), linear-gradient(126deg, rgba(238,230,255,0.65) 0%, rgba(245,233,242,0.65) 62%, rgba(248,209,173,0.65) 100%)',
                }}
              />

              {/* Card 1: Top-Left (195x195, 1:296) */}
              <motion.div
                animate={!rm && clarityCollageHovered ? { x: -8, y: -8 } : { x: 0, y: 0 }}
                transition={FIGMA_GENTLE_1280}
                className="absolute top-0 left-0 h-[142px] w-[142px] overflow-hidden rounded-[19.5px] border-[4px] border-white bg-white shadow-[0_8px_16px_-2px_rgba(0,0,0,0.12)] sm:left-[4%] sm:h-[195px] sm:w-[195px] sm:border-[5px]"
              >
                <BlurImage
                  src="/images/clarity/clarity-1.webp"
                  alt="Family and mentor discussion illustration"
                  wrapperClassName="h-full w-full"
                  className="h-full w-full object-cover"
                />
              </motion.div>

              {/* Card 2: Top-Right (150x150, 1:300) */}
              <motion.div
                animate={!rm && clarityCollageHovered ? { x: 8, y: -6 } : { x: 0, y: 0 }}
                transition={FIGMA_GENTLE_1280}
                className="absolute top-[16px] right-0 h-[116px] w-[116px] overflow-hidden rounded-[19.5px] border-[4px] border-white bg-white shadow-[0_16px_20px_-4px_rgba(0,0,0,0.12)] sm:top-[22px] sm:right-[2%] sm:h-[150px] sm:w-[150px] sm:border-[5px]"
              >
                <BlurImage
                  src="/images/clarity/clarity-2.webp"
                  alt="Finding perspective spotlight illustration"
                  wrapperClassName="h-full w-full"
                  className="h-full w-full object-cover"
                />
              </motion.div>

              {/* Card 3: Center Window Portal (101x99, 1:292) */}
              <motion.div
                animate={!rm && clarityCollageHovered ? { scale: 1.07 } : { scale: 1 }}
                transition={FIGMA_GENTLE_1280}
                className="absolute top-[152px] left-[48%] h-[82px] w-[84px] overflow-hidden rounded-[16px] border-[4px] border-white bg-white shadow-[0_16px_20px_-4px_rgba(0,0,0,0.12)] sm:top-[186px] sm:left-[54%] sm:h-[99px] sm:w-[101px] sm:rounded-[19.5px] sm:border-[5px]"
              >
                <BlurImage
                  src="/images/clarity/clarity-3.webp"
                  alt="Opening new horizons illustration"
                  wrapperClassName="h-full w-full"
                  className="h-full w-full object-cover"
                />
              </motion.div>

              {/* Card 4: Far-Right Mirror Reflection (114x112, 1:298) */}
              <motion.div
                animate={!rm && clarityCollageHovered ? { x: 10, y: 2 } : { x: 0, y: 0 }}
                transition={FIGMA_GENTLE_1280}
                className="absolute top-[162px] right-0 h-[86px] w-[88px] overflow-hidden rounded-[16px] border-[4px] border-white bg-white shadow-[0_16px_20px_-4px_rgba(0,0,0,0.12)] sm:top-[198px] sm:-right-6 sm:h-[108px] sm:w-[110px] sm:rounded-[19.5px] sm:border-[5px]"
              >
                <BlurImage
                  src="/images/clarity/clarity-4.webp"
                  alt="Self-understanding mirror illustration"
                  wrapperClassName="h-full w-full"
                  className="h-full w-full object-cover"
                />
              </motion.div>

              {/* Card 5: Bottom-Left Crossroads (189x189, 1:294) */}
              <motion.div
                animate={!rm && clarityCollageHovered ? { x: -6, y: 4 } : { x: 0, y: 0 }}
                transition={FIGMA_GENTLE_1280}
                className="absolute bottom-[68px] left-0 h-[140px] w-[140px] overflow-hidden rounded-[19.5px] border-[4px] border-white bg-white shadow-[0_16px_20px_-4px_rgba(0,0,0,0.12)] sm:bottom-[82px] sm:left-[2%] sm:h-[189px] sm:w-[189px] sm:border-[5px]"
              >
                <BlurImage
                  src="/images/clarity/clarity-5.webp"
                  alt="Student standing at crossroads illustration"
                  wrapperClassName="h-full w-full"
                  className="h-full w-full object-cover"
                />
              </motion.div>

              {/* Card 6: Bottom-Right Classroom Confidence (190x191, 1:308) */}
              <motion.div
                animate={!rm && clarityCollageHovered ? { x: 8, y: 8 } : { x: 0, y: 0 }}
                transition={FIGMA_GENTLE_1280}
                className="absolute right-0 -bottom-2 h-[144px] w-[144px] overflow-hidden rounded-[19.5px] border-[4px] border-white bg-white shadow-[0_16px_20px_-4px_rgba(0,0,0,0.12)] sm:-bottom-3 sm:h-[191px] sm:w-[190px] sm:border-[5px]"
              >
                <BlurImage
                  src="/images/clarity/clarity-6.webp"
                  alt="Speaking with confidence in classroom"
                  wrapperClassName="h-full w-full"
                  className="h-full w-full object-cover"
                />
              </motion.div>

              {/* Floating Bottom-Left Pill Badge (Figma 1:302 — bg-[#6b638c] 239x69 rounded-[15px]) */}
              <motion.div
                animate={!rm && clarityCollageHovered ? { y: 4 } : { y: 0 }}
                transition={FIGMA_GENTLE_1280}
                className="absolute bottom-0 left-0 flex h-[60px] w-[198px] flex-col justify-center rounded-[15px] bg-[#6b638c] px-4 shadow-md sm:h-[69px] sm:w-[239px] sm:px-5"
              >
                <div className="font-wix-display text-[16px] font-bold leading-[22px] tracking-[-0.5px] text-white sm:text-[20px] sm:leading-[26px]">
                  Beyond the Obvious
                </div>
                <div className="mt-0.5 font-wix-text text-[9.5px] font-medium tracking-[0.24px] text-[#ccfbf1] sm:text-[10px]">
                  Room to Discover
                </div>
              </motion.div>
            </motion.div>
          </div>
        </motion.section>

        {/* =====================================================================
            5. WHY CONVERSATION MATTERS / PAUSE ORB (Figma 1:3472 -> 1:2599)
               AFTER_DELAY 0.3s -> CHANGE_TO 1:363 (GENTLE 2.56s) + Group 18 ON_HOVER (0.3s EASE_OUT)
           ===================================================================== */}
        <motion.section
          initial={rm ? false : { opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.12 }}
          transition={FIGMA_EASE_OUT_500}
          className="bg-[#f5f0ff] py-12 sm:py-20 dark:bg-[#1d192b]"
        >
          <div className="mx-auto grid max-w-[1280px] grid-cols-1 items-center gap-12 px-6 sm:px-10 lg:grid-cols-12 lg:px-[80px]">
            <div className="lg:col-span-6">
              <p className="font-wix-text text-[11px] font-bold uppercase leading-[16.5px] tracking-[1.32px] text-[#765c9c] dark:text-[#c7b1ea]">
                Why conversation matters
              </p>
              <h2 className="mt-4 max-w-[584px] font-wix-display text-[2.25rem] font-medium leading-[1.06] tracking-[-0.04em] text-[#29253a] sm:text-[3.25rem] lg:text-[60px] lg:leading-[62.4px] lg:tracking-[-2.4px] dark:text-white">
                Sometimes, a different perspective changes everything.
              </h2>
              <p className="mt-6 max-w-[394px] font-wix-text text-[16px] leading-[27.2px] text-[#686579] dark:text-[#c9c3d5]">
                Advice, comparison and endless options can make an important decision feel even
                louder. A thoughtful conversation creates space to pause, notice what is really
                going on and move with intention.
              </p>
            </div>

            <div className="relative mx-auto flex h-[370px] w-full max-w-[560px] items-center justify-center sm:h-[430px] lg:col-span-6">
              {/* Pill 1: Top-Left ("Choose something safe." -38.51deg -> -26deg) */}
              <motion.div
                initial={false}
                animate={
                  pillsSettled
                    ? { rotate: -26, x: 0, y: 0 }
                    : { rotate: -38.51, x: -12, y: -10 }
                }
                transition={FIGMA_GENTLE_2555}
                className="absolute top-6 left-0 flex h-[44px] items-center justify-center rounded-full border border-[#e5dfef] bg-white px-6 shadow-[0_4px_25px_rgba(41,37,58,0.07)] sm:left-2 dark:border-[#342d49] dark:bg-[#262138]"
              >
                <span className="font-wix-text text-[11px] text-[#686579] whitespace-nowrap dark:text-[#ddd6eb]">
                  &ldquo;Choose something safe.&rdquo;
                </span>
              </motion.div>

              {/* Pill 2: Top-Right ("Too many options" +45deg -> +32deg) */}
              <motion.div
                initial={false}
                animate={
                  pillsSettled
                    ? { rotate: 32, x: 0, y: 0 }
                    : { rotate: 45, x: 10, y: -8 }
                }
                transition={FIGMA_GENTLE_2555}
                className="absolute top-10 right-0 flex h-[44px] items-center justify-center rounded-full border border-[#e5dfef] bg-white px-6 shadow-[0_4px_25px_rgba(41,37,58,0.07)] sm:right-4 dark:border-[#342d49] dark:bg-[#262138]"
              >
                <span className="font-wix-text text-[11px] text-[#686579] whitespace-nowrap dark:text-[#ddd6eb]">
                  Too many options
                </span>
              </motion.div>

              {/* Pill 3: Bottom-Left ("What if I get it wrong?" +19.65deg -> +14deg) */}
              <motion.div
                initial={false}
                animate={
                  pillsSettled
                    ? { rotate: 14, x: 0, y: 0 }
                    : { rotate: 19.65, x: -10, y: 10 }
                }
                transition={FIGMA_GENTLE_2555}
                className="absolute bottom-6 left-2 flex h-[44px] items-center justify-center rounded-full border border-[#e5dfef] bg-white px-6 shadow-[0_4px_25px_rgba(41,37,58,0.07)] sm:left-6 dark:border-[#342d49] dark:bg-[#262138]"
              >
                <span className="font-wix-text text-[11px] text-[#686579] whitespace-nowrap dark:text-[#ddd6eb]">
                  What if I get it wrong?
                </span>
              </motion.div>

              {/* Pill 4: Bottom-Right ("What is everyone else doing?" -30deg -> -22deg) */}
              <motion.div
                initial={false}
                animate={
                  pillsSettled
                    ? { rotate: -22, x: 0, y: 0 }
                    : { rotate: -30, x: 12, y: 8 }
                }
                transition={FIGMA_GENTLE_2555}
                className="absolute right-0 bottom-10 flex h-[44px] items-center justify-center rounded-full border border-[#e5dfef] bg-white px-6 shadow-[0_4px_25px_rgba(41,37,58,0.07)] sm:right-2 dark:border-[#342d49] dark:bg-[#262138]"
              >
                <span className="font-wix-text text-[11px] text-[#686579] whitespace-nowrap dark:text-[#ddd6eb]">
                  What is everyone else doing?
                </span>
              </motion.div>

              {/* Central PAUSE Circle (Group 18: 280x280 bg-[#ffe79a] + 30px #eee8f8 halo -> ON_HOVER 0.3s EASE_OUT) */}
              <motion.div
                whileHover={
                  rm
                    ? undefined
                    : {
                        scale: 1.045,
                        boxShadow: '0px 0px 0px 38px rgba(238, 232, 248, 0.95)',
                      }
                }
                transition={FIGMA_EASE_OUT_300}
                className="relative z-10 flex h-[215px] w-[215px] flex-col items-center justify-center rounded-full bg-[#ffe79a] px-6 text-center shadow-[0_0_0_18px_#eee8f8] sm:h-[280px] sm:w-[280px] sm:px-8 sm:shadow-[0_0_0_30px_#eee8f8] dark:shadow-[0_0_0_18px_rgba(118,92,156,0.25)] sm:dark:shadow-[0_0_0_30px_rgba(118,92,156,0.25)]"
              >
                <span className="font-wix-text text-[11px] font-bold uppercase leading-[18px] tracking-[2.3px] text-[#29253a] sm:text-[12.8px]">
                  PAUSE
                </span>
                <p className="mt-3 font-wix-display text-[19px] font-medium leading-[1.35] text-[#29253a] sm:mt-4 sm:text-[25px] sm:leading-[1.45]">
                  Your perspective belongs in the picture.
                </p>
                <span className="mt-3 font-wix-text text-[9.5px] leading-[15px] text-[#29253a] sm:mt-5 sm:text-[10px]">
                  understand &rarr; explore &rarr; choose
                </span>
              </motion.div>
            </div>
          </div>
        </motion.section>

        {/* =====================================================================
            6. MEET DEEPAK SOGANI (Figma 1:3478 -> 1:2619)
               Arch Portrait MOUSE_ENTER / whileInView -> CHANGE_TO 1:400 (GENTLE 1.28s)
           ===================================================================== */}
        <motion.section
          initial={rm ? false : { opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.12 }}
          transition={FIGMA_EASE_OUT_500}
          className="mx-auto max-w-[1240px] px-6 py-12 sm:px-10 sm:py-20"
        >
          <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <motion.div
                initial={rm ? false : { scale: 0.72, opacity: 0.85 }}
                whileInView={{ scale: 1, opacity: 1 }}
                whileHover={rm ? undefined : { scale: 1.02 }}
                viewport={{ once: true, amount: 0.3 }}
                transition={FIGMA_GENTLE_1280}
                style={{ transformOrigin: 'center center' }}
                className="relative mx-auto w-full max-w-[397px]"
              >
                <div className="overflow-hidden rounded-t-[198px] rounded-b-[26px] bg-[#eee6ff]">
                  <BlurImage
                    src="/images/founder/deepak-sogani.webp"
                    alt="Deepak Sogani smiling"
                    wrapperClassName="h-[340px] w-full sm:h-[544px]"
                    className="h-[340px] w-full object-cover sm:h-[544px]"
                  />
                </div>
                <div className="absolute right-3 bottom-4 flex h-[118px] w-[118px] -rotate-6 flex-col items-center justify-center rounded-full bg-[#ffe79a] p-3 text-center shadow-md sm:h-[129px] sm:w-[129px]">
                  <span className="font-wix-text text-[11px] font-medium leading-[1.45] text-[#29253a]">
                    Founder &amp; mentor
                    <br />
                    Jaipur, India
                  </span>
                </div>
              </motion.div>
            </div>

            <div className="lg:col-span-7">
              <p className="font-wix-text text-[11px] font-bold uppercase leading-[16.5px] tracking-[1.32px] text-[#765c9c] dark:text-[#c7b1ea]">
                Meet Deepak Sogani
              </p>
              <h2 className="mt-3.5 max-w-[657px] font-wix-display text-[2.5rem] font-medium leading-[1.06] tracking-[-0.04em] text-[#29253a] sm:text-[3.5rem] lg:text-[60px] lg:leading-[62.4px] lg:tracking-[-2.4px] dark:text-white">
                Experience, offered with{' '}
                <span className="relative inline-block">
                  <span className="relative z-10">curiosity.</span>
                  <BrushUnderline />
                </span>
              </h2>

              <p className="mt-7 max-w-[600px] font-wix-text text-[17px] leading-[28.9px] text-[#686579] dark:text-[#c9c3d5]">
                After decades across corporate leadership, entrepreneurship and higher education,
                Deepak chose to dedicate his next chapter to helping young people think through the
                questions that shape their lives.
              </p>

              <blockquote className="mt-7 max-w-[620px] border-l-[3px] border-[#f6b47d] pl-[22px] font-wix-display text-[22px] font-medium leading-[31.9px] text-[#29253a] dark:text-white">
                &ldquo;My role is not to hand over answers. It is to listen, ask useful questions
                and help a young person see more clearly for themselves.&rdquo;
              </blockquote>

              <div className="mt-8 flex items-center gap-4">
                <span className="font-wix-display text-[42px] font-semibold leading-none text-[#29253a] dark:text-white">
                  35+
                </span>
                <span className="max-w-[220px] font-wix-text text-[11px] leading-[16.5px] text-[#686579] dark:text-[#b4acc6]">
                  years of lived, professional and educational experience
                </span>
              </div>

              <div className="mt-8">
                <FigmaPrimaryLink
                  href="/about"
                  label="Read Founder’s story"
                  widthClass="w-full sm:w-auto sm:min-w-[256px]"
                  reducedMotion={rm}
                />
              </div>
            </div>
          </div>
        </motion.section>

        {/* =====================================================================
            7. HOW A CONVERSATION MOVES FORWARD (Figma Process 1:3479)
               42px SVG Step Rings + Active Outer Halo + 1px Connector Line + ON_HOVER GENTLE 1.28s
           ===================================================================== */}
        <section
          onMouseEnter={() => setProcessHovered(true)}
          onMouseLeave={() => setProcessHovered(false)}
          className="bg-[#29253a] py-24 text-white"
        >
          <div className="mx-auto max-w-[1184px] px-6 sm:px-10 lg:px-0">
            <div className="flex flex-col justify-between gap-8 lg:flex-row lg:items-end">
              <div className="max-w-[720px]">
                <p className="font-wix-text text-[11px] font-bold uppercase leading-[16.5px] tracking-[1.32px] text-[#f6b47d]">
                  A human process, not a formula
                </p>
                <h2 className="mt-3.5 font-wix-display text-[2.25rem] font-medium leading-[1.06] tracking-[-0.04em] text-white sm:text-[3.25rem] lg:text-[60px] lg:leading-[62.4px] lg:tracking-[-2.4px]">
                  How a conversation
                  <br />
                  moves forward.
                </h2>
              </div>
              <p className="max-w-[380px] font-wix-text text-[16px] leading-[27.2px] text-[#bdb7c9]">
                Structured enough to create momentum. Flexible enough to meet the young person where
                they are.
              </p>
            </div>

            <div className="mt-16 grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-5 lg:gap-[22px]">
              {PROCESS_STEPS.map((s, idx) => {
                const isActive = activeProcessStep === idx;
                return (
                  <button
                    key={s.step}
                    type="button"
                    aria-pressed={isActive}
                    onMouseEnter={() => setActiveProcessStep(idx)}
                    onFocus={() => setActiveProcessStep(idx)}
                    onClick={() => setActiveProcessStep(idx)}
                    className="group cursor-pointer text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f6b47d] focus-visible:ring-offset-4 focus-visible:ring-offset-[#29253a] rounded-xl"
                  >
                    {/* 42px Ring + Glowing Halo + Horizontal Line */}
                    <div className="flex items-center gap-[10px]">
                      <div className="relative flex h-[42px] w-[42px] shrink-0 items-center justify-center">
                        {isActive && (
                          <motion.img
                            layoutId="process-step-halo"
                            transition={FIGMA_GENTLE_1280}
                            src="/icons/process-ring-halo.svg"
                            alt=""
                            width={52}
                            height={52}
                            aria-hidden="true"
                            className="pointer-events-none absolute -inset-[5px] max-w-none"
                          />
                        )}
                        <img loading="lazy" decoding="async"
                          src={
                            isActive
                              ? '/icons/process-ring-active.svg'
                              : '/icons/process-ring-idle.svg'
                          }
                          alt=""
                          width={42}
                          height={42}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0"
                        />
                        <span
                          className={`relative z-10 font-wix-text text-[11px] transition-colors duration-500 ${
                            isActive ? 'font-semibold text-white' : 'text-[#b8b1c8]'
                          }`}
                        >
                          {s.step}
                        </span>
                      </div>
                      <div className="h-px flex-1 bg-[#5c566a]" />
                    </div>

                    <h3
                      className={`mt-6 font-wix-display text-[24px] leading-[36px] tracking-[-0.96px] transition-colors duration-500 ${
                        isActive ? 'font-semibold text-white' : 'font-normal text-[#b8b1c8] group-hover:text-white'
                      }`}
                    >
                      {s.title}
                    </h3>
                    <p className="mt-2 font-wix-text text-[13px] leading-[22.1px] text-[#d5cfdf]">
                      {s.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* =====================================================================
            7B. HYPERFRAMES SCROLL-SCRUBBED VIDEO (Plays smoothly with page scroll)
           ===================================================================== */}
        <section
          ref={setScrollVideoSectionRef}
          className="w-full overflow-hidden bg-white dark:bg-[#14111e]"
        >
          <video
            ref={setScrollVideoRef}
            src={
              process.env.NEXT_PUBLIC_MEDIA_BASE_URL
                ? `${process.env.NEXT_PUBLIC_MEDIA_BASE_URL.replace(/\/+$/, '')}/videos/unfoldinn-loop.mp4?v=scrub`
                : 'https://media.unfoldinn.com/videos/unfoldinn-loop.mp4?v=scrub'
            }
            poster="/images/founder/group-featured.webp"
            muted
            playsInline
            preload="metadata"
            aria-label="Untangling perspectives into clarity"
            className="block aspect-video h-auto w-full object-cover"
          />
        </section>

        {/* =====================================================================
            8. WHAT CAN CHANGE THROUGH MENTORING? (Figma 1:2704 / 1:3493)
               5 Article Cards (227x231) -> ON_HOVER CHANGE_TO 1:708..1:791 (GENTLE 1.28s)
           ===================================================================== */}
        <motion.section
          initial={rm ? false : { opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.12 }}
          transition={FIGMA_EASE_OUT_500}
          className="mx-auto max-w-[1240px] px-6 py-12 sm:px-10 sm:py-20"
        >
          <div className="max-w-[760px]">
            <p className="font-wix-text text-[11px] font-bold uppercase leading-[16.5px] tracking-[1.32px] text-[#765c9c] dark:text-[#c7b1ea]">
              Possibilities, not promises
            </p>
            <h2 className="mt-3.5 font-wix-display text-[2.25rem] font-medium leading-[1.06] tracking-[-0.04em] text-[#29253a] sm:text-[3.25rem] lg:text-[60px] lg:leading-[62.4px] lg:tracking-[-2.4px] dark:text-white">
              What can change through
              <br />
              <span className="relative inline-block">
                <span className="relative z-10">mentoring?</span>
                <BrushUnderline />
              </span>
            </h2>
          </div>

          <div className="mt-8 grid grid-cols-2 gap-3 sm:mt-12 sm:gap-4 lg:grid-cols-5">
            {OUTCOMES.map((o, idx) => {
              const Icon = o.icon;
              return (
                <motion.article
                  key={o.num}
                  whileHover={rm ? undefined : { y: -6, scale: 1.015 }}
                  transition={FIGMA_GENTLE_1280}
                  className={`group flex min-h-[148px] flex-col justify-between rounded-[20px] border border-[#e5dfef] bg-white p-4 shadow-[0_2px_10px_rgba(41,37,58,0.03)] transition-all duration-500 hover:border-[#e39a5d]/80 hover:bg-[radial-gradient(circle_at_72%_28%,rgba(255,231,154,0.48)_0%,rgba(255,250,240,0.85)_48%,#ffffff_100%)] hover:shadow-[0_14px_30px_-8px_rgba(227,154,93,0.22)] sm:min-h-[231px] sm:rounded-[22px] sm:p-6 dark:border-[#4b4268] dark:bg-[#1d192b] dark:hover:border-[#f6b47d] dark:hover:bg-[#251f38] ${
                    idx === OUTCOMES.length - 1 ? 'col-span-2 lg:col-span-1' : ''
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] font-semibold text-[#765c9c] dark:text-[#c7b1ea]">
                      {o.num}
                    </span>
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f5f0ff] text-[#e39a5d] transition-colors duration-500 group-hover:bg-[#29253a] group-hover:text-[#ffe79a] sm:h-9 sm:w-9 dark:bg-[#262138]">
                      <Icon className="h-4 w-4" />
                    </span>
                  </div>
                  <div className="mt-4 sm:mt-8">
                    <h3 className="font-wix-display text-[18px] font-medium text-[#29253a] sm:text-[22px] dark:text-white">
                      {o.title}
                    </h3>
                    <p className="mt-1.5 font-wix-text text-[12px] leading-[1.55] text-[#686579] sm:mt-2 sm:text-[13px] sm:leading-[1.6] dark:text-[#c9c3d5]">
                      {o.desc}
                    </p>
                  </div>
                </motion.article>
              );
            })}
          </div>
        </motion.section>

        {/* =====================================================================
            9. FOR PARENTS & FOR INSTITUTIONS SPLIT CARDS (Figma 1:2753 / 1:3512)
               583x380 each -> ON_HOVER CHANGE_TO 1:814 / 1:841 (GENTLE 1.28s)
           ===================================================================== */}
        <motion.section
          initial={rm ? false : { opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.12 }}
          transition={FIGMA_EASE_OUT_500}
          className="mx-auto max-w-[1240px] px-6 py-8 sm:px-10"
        >
          <div className="grid grid-cols-1 gap-[24px] md:grid-cols-2">
            {/* For Parents */}
            <motion.div
              whileHover={rm ? undefined : { y: -5 }}
              transition={FIGMA_GENTLE_1280}
              className="flex min-h-[280px] flex-col justify-between rounded-[28px] bg-[#eee6ff] p-6 sm:min-h-[380px] sm:p-[55px]"
            >
              <div>
                <p className="font-wix-text text-[12px] font-extrabold uppercase tracking-[1.32px] text-[#524588]">
                  For parents
                </p>
                <h3 className="mt-4 font-wix-display text-[26px] font-medium leading-[1.18] tracking-[-0.02em] text-[#29253a] sm:text-[34px]">
                  Support their thinking, not just their decision.
                </h3>
                <p className="mt-4 max-w-[473px] font-wix-text text-[15px] leading-[1.65] text-[#686579] sm:text-[16px]">
                  Unfoldinn complements a parent&rsquo;s role by making space for reflection,
                  exploration and growing independence.
                </p>
              </div>
              <Link
                href="/for-parents"
                className="group mt-7 inline-flex h-[48px] w-full items-center justify-center gap-3 rounded-[100px] border border-[#e5dfef] bg-white/85 px-6 font-wix-text text-[14px] font-semibold text-[#29253a] transition-all duration-500 hover:bg-white sm:mt-8 sm:w-fit sm:min-w-[256px] sm:px-7"
              >
                <span>Understand the approach</span>
                <img loading="lazy" decoding="async"
                  src="/icons/arrow-right-circle-parents.svg"
                  alt=""
                  width={20}
                  height={20}
                  aria-hidden="true"
                  className="transition-transform duration-500 group-hover:translate-x-1"
                />
              </Link>
            </motion.div>

            {/* For Institutions */}
            <motion.div
              whileHover={rm ? undefined : { y: -5 }}
              transition={FIGMA_GENTLE_1280}
              className="flex min-h-[280px] flex-col justify-between rounded-[28px] bg-[#f6b47d] p-6 sm:min-h-[380px] sm:p-[55px]"
            >
              <div>
                <p className="font-wix-text text-[12px] font-extrabold uppercase tracking-[1.32px] text-[#524588]">
                  For institutions
                </p>
                <h3 className="mt-4 font-wix-display text-[26px] font-medium leading-[1.18] tracking-[-0.02em] text-[#29253a] sm:text-[34px]">
                  Life readiness belongs alongside academics.
                </h3>
                <p className="mt-4 max-w-[473px] font-wix-text text-[15px] leading-[1.65] text-[#4c4050] sm:text-[16px]">
                  Explore thoughtful mentoring conversations and programmes for students navigating
                  choices and transitions.
                </p>
              </div>
              <Link
                href="/for-institutions"
                className="group mt-7 inline-flex h-[48px] w-full items-center justify-center gap-3 rounded-[100px] bg-[#29253a] px-6 font-wix-text text-[14px] font-semibold text-white transition-all duration-500 hover:bg-[#3a3451] sm:mt-8 sm:w-fit sm:min-w-[256px] sm:px-7"
              >
                <span>Explore a collaboration</span>
                <img loading="lazy" decoding="async"
                  src="/icons/arrow-right-circle-institutions.svg"
                  alt=""
                  width={20}
                  height={20}
                  aria-hidden="true"
                  className="transition-transform duration-500 group-hover:translate-x-1"
                />
              </Link>
            </motion.div>
          </div>
        </motion.section>

        {/* =====================================================================
            10. STUDENT VOICES + FLOATING BADGE PORTRAIT + CONTINUOUS MARQUEE
                (Figma 1:2974 / 1:3643: Group 38 ON_HOVER 0.5s EASE_OUT +
                 Component 1 AFTER_DELAY 0.5s -> LINEAR 10s marquee)
           ===================================================================== */}
        <motion.section
          initial={rm ? false : { opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.1 }}
          transition={FIGMA_EASE_OUT_500}
          className="relative overflow-hidden py-12 sm:py-20"
        >
          {/* Figma background soft ellipses (Ellipse 4 & Ellipse 3) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-40 left-10 h-[520px] w-[520px] rounded-full bg-[#f5f0ff]/75 blur-3xl dark:bg-[#251f38]/40"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-10 bottom-0 h-[560px] w-[560px] rounded-full bg-[#fcefee]/70 blur-3xl dark:bg-[#3d2c2e]/30"
          />

          <div className="relative mx-auto max-w-[1240px] px-6 sm:px-10">
            <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
              <div>
                <p className="font-wix-text text-[11px] font-bold uppercase leading-[16.5px] tracking-[1.32px] text-[#765c9c] dark:text-[#c7b1ea]">
                  Possibilities, not promises
                </p>
                <h2 className="mt-3.5 font-wix-display text-[2.25rem] font-medium leading-[1.06] tracking-[-0.04em] text-[#29253a] sm:text-[3.25rem] lg:text-[60px] lg:leading-[62.4px] lg:tracking-[-2.4px] dark:text-white">
                  Voices from students
                  <br />
                  &amp; <span className="relative inline-block">alumni.<BrushUnderline /></span>
                </h2>
              </div>

              {/* Social Proof Avatars (Figma 1:2989) */}
              <div className="flex items-center gap-3.5 pb-2">
                <div className="flex -space-x-2.5">
                  {['P', 'V', 'J', 'A'].map((initial, i) => (
                    <span
                      key={initial + i}
                      className="flex h-[37px] w-[37px] items-center justify-center rounded-full border-2 border-white bg-[#29253a] font-wix-display text-xs font-semibold text-[#f6b47d] shadow-sm"
                    >
                      {initial}
                    </span>
                  ))}
                </div>
                <span className="font-wix-text text-[14px] font-semibold text-[#29253a] dark:text-white">
                  Trusted by 3k+ Students Globally
                </span>
                <Link
                  href="/voices"
                  className="ml-2 inline-flex items-center gap-1 rounded-full bg-[#f5f0ff] px-3 py-1 font-wix-text text-[12px] font-semibold text-[#765c9c] transition-colors hover:bg-[#e8ddfc] dark:bg-[#262138] dark:text-[#f6b47d]"
                >
                  Read all voices <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>

            <div className="mt-12 grid grid-cols-1 items-end gap-10 lg:grid-cols-12">
              {/* Left HeroVisualsAndBadges / Group 38 (Figma 1:3400 -> ON_HOVER 0.5s EASE_OUT) */}
              <motion.div
                whileHover={rm ? undefined : 'hovered'}
                className="relative mx-auto flex h-[310px] w-full max-w-[330px] items-center justify-center sm:h-[430px] sm:max-w-[480px] lg:col-span-5"
              >
                {/* Subtle circular backdrop (430x430) */}
                <div
                  aria-hidden="true"
                  className="absolute h-[290px] w-[290px] rounded-full bg-[#f1ecfb] sm:h-[410px] sm:w-[410px] dark:bg-[#241e36]"
                />

                {/* Portrait Image Card (334x417) */}
                <div className="relative h-[280px] w-[224px] overflow-hidden rounded-[22px] sm:rounded-[26px] bg-[#eee6ff] shadow-md sm:h-[417px] sm:w-[334px]">
                  <img loading="lazy" decoding="async"
                    src="/images/founder/group-featured.webp"
                    alt="Deepak Sogani with Unfoldinn students and alumni"
                    className="h-full w-full object-cover"
                  />
                </div>

                {/* Floating Badge 1: Top-Left ("Guided by / Experience", Figma 1:3404) */}
                <motion.div
                  variants={{ hovered: { x: -6, y: -4 } }}
                  transition={FIGMA_EASE_OUT_500}
                  className="absolute top-14 left-0 flex items-center gap-2.5 rounded-2xl border border-[#e5dfef] bg-white px-3.5 py-2.5 shadow-[0_10px_25px_rgba(41,37,58,0.1)] dark:border-[#342d49] dark:bg-[#1d192b]"
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#ffe79a] text-[#29253a]">
                    <Star className="h-3.5 w-3.5 fill-current" />
                  </span>
                  <div>
                    <div className="font-wix-text text-[10px] text-[#686579] dark:text-[#b4acc6]">
                      Guided by
                    </div>
                    <div className="font-wix-display text-[13px] font-bold text-[#29253a] dark:text-white">
                      Experience
                    </div>
                  </div>
                </motion.div>

                {/* Floating Badge 2: Bottom-Left ("Real conversations. / Meaningful perspectives.", Figma 1:3412) */}
                <motion.div
                  variants={{ hovered: { x: -6, y: 4 } }}
                  transition={FIGMA_EASE_OUT_500}
                  className="absolute bottom-10 left-0 flex items-center gap-2.5 rounded-2xl border border-[#e5dfef] bg-white px-4 py-2.5 shadow-[0_10px_25px_rgba(41,37,58,0.1)] dark:border-[#342d49] dark:bg-[#1d192b]"
                >
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-[#3d734f]" />
                  <div>
                    <div className="font-wix-text text-[10px] text-[#686579] dark:text-[#b4acc6]">
                      Real conversations.
                    </div>
                    <div className="font-wix-display text-[12.5px] font-bold text-[#29253a] dark:text-white">
                      Meaningful perspectives.
                    </div>
                  </div>
                </motion.div>

                {/* Floating Badge 3: Middle-Right ("Confidence / to make your own / Choices", Figma 1:3418) */}
                <motion.div
                  variants={{ hovered: { x: 6, y: -4 } }}
                  transition={FIGMA_EASE_OUT_500}
                  className="absolute top-10 right-0 rounded-2xl border border-[#e5dfef] bg-white px-4 py-3.5 shadow-[0_12px_28px_rgba(41,37,58,0.12)] dark:border-[#342d49] dark:bg-[#1d192b]"
                >
                  <div className="font-wix-display text-[15px] font-bold text-[#29253a] dark:text-white">
                    Confidence
                  </div>
                  <div className="mt-0.5 font-wix-text text-[10.5px] text-[#686579] dark:text-[#b4acc6]">
                    to make your own
                  </div>
                  <div className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-[#f5f0ff] px-2.5 py-0.5 font-wix-display text-[13px] font-bold text-[#765c9c] dark:bg-[#262138] dark:text-[#f6b47d]">
                    <span>Choices</span>
                    <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                  </div>
                </motion.div>
              </motion.div>

              {/* Right Continuous Horizontal Student Carousel / Marquee (Component 1: 211x276 cards, LINEAR) */}
              <div
                onMouseEnter={() => setMarqueePaused(true)}
                onMouseLeave={() => setMarqueePaused(false)}
                onTouchStart={() => setMarqueePaused(true)}
                onTouchEnd={() => setMarqueePaused(false)}
                className="overflow-hidden lg:col-span-7"
              >
                {(() => {
                  const repeatCount = Math.max(1, Math.ceil(4 / Math.max(testimonials.length, 1)));
                  const baseSet = Array.from({ length: repeatCount }, () => testimonials).flat();
                  const loopItems = [...baseSet, ...baseSet];

                  return (
                    <div
                      className="unfoldinn-marquee-track gap-[15px] pr-[15px]"
                      style={{
                        animationPlayState: marqueePaused ? 'paused' : 'running',
                      }}
                    >
                      {loopItems.map((s, idx) => {
                        const storySlug = encodeURIComponent(
                          String(s.name || '')
                            .toLowerCase()
                            .trim()
                            .replace(/[^a-z0-9]+/g, '-')
                            .replace(/(^-|-$)/g, '')
                        );
                        const isDuplicate = idx >= baseSet.length;

                        return (
                          <Link
                            key={`${s.name}-${idx}`}
                            href={`/voices?story=${storySlug}`}
                            aria-label={isDuplicate ? undefined : `Read ${s.name}'s full story`}
                            aria-hidden={isDuplicate ? 'true' : undefined}
                            tabIndex={isDuplicate ? -1 : undefined}
                            style={{ WebkitBackfaceVisibility: 'hidden', backfaceVisibility: 'hidden' }}
                            className="group relative block h-[276px] w-[211px] shrink-0 overflow-hidden rounded-[20px] bg-[#29253a] text-white shadow-sm isolate"
                          >
                            {s.img && !s.img.startsWith('/images/students/') ? (
                              <img
                                src={s.img}
                                alt={s.name}
                                loading="eager"
                                decoding="async"
                                onError={(e) => {
                                  e.currentTarget.style.display = 'none';
                                }}
                                className="absolute inset-0 h-full w-full object-cover opacity-90 grayscale transition-all duration-700 group-hover:scale-105 group-hover:grayscale-0"
                              />
                            ) : (
                              <div className="absolute inset-0 flex h-full w-full items-center justify-center bg-gradient-to-br from-[#3a3354] via-[#29253a] to-[#1e1a2b]">
                                <span className="font-wix-display text-5xl font-semibold text-white/20">
                                  {String(s.name || 'U').charAt(0)}
                                </span>
                              </div>
                            )}

                            <div className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-t from-[#29253a] via-[#29253a]/40 to-transparent" />

                            {/* Top-right 24px circular arrow indicator */}
                            <div className="absolute top-4 right-4 z-20 flex h-[24px] w-[24px] items-center justify-center rounded-full bg-white/25 transition-transform duration-300 group-hover:scale-110 group-hover:bg-white/40">
                              <img
                                loading="eager"
                                decoding="async"
                                src="/icons/arrow-up-right-white.svg"
                                alt=""
                                width={12}
                                height={12}
                                aria-hidden="true"
                              />
                            </div>

                            {/* Bottom copy & subtle indicator dots */}
                            <div className="absolute inset-x-4 bottom-4 z-20">
                              <p className="line-clamp-3 font-wix-text text-[11.5px] leading-[1.45] text-[#e5dfef]">
                                &ldquo;{s.quote}&rdquo;
                              </p>
                              <div className="mt-2.5 flex items-center justify-between gap-2">
                                <div className="font-wix-display text-[14.5px] font-semibold leading-tight text-white">
                                  {s.name}
                                </div>
                                <div aria-hidden="true" className="flex items-center gap-1 shrink-0">
                                  <span className="h-1.5 w-3 rounded-full bg-[#ffe79a]" />
                                  <span className="h-1.5 w-1.5 rounded-full bg-white/40" />
                                  <span className="h-1.5 w-1.5 rounded-full bg-white/40" />
                                </div>
                              </div>
                            </div>
                          </Link>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        </motion.section>

        {/* =====================================================================
            11. FREQUENTLY ASKED QUESTIONS (Figma Frame 1016 / 1:2920)
                Outer textured canvas + Rounded inner container + Left Illustration + Right Accordion
           ===================================================================== */}
        <motion.section
          initial={rm ? false : { opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.1 }}
          transition={FIGMA_EASE_OUT_500}
          className="relative overflow-hidden bg-[#29253a] px-4 py-14 text-white sm:px-10 sm:py-16"
        >
          <img loading="lazy" decoding="async"
            src="/images/faq/faq-backdrop.webp"
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-20"
          />

          <div className="relative mx-auto max-w-[1122px] bg-transparent px-6 py-8 sm:px-10 sm:py-10">
            <div className="grid grid-cols-1 items-start gap-12 lg:grid-cols-12">
              {/* Left Column: Title + Custom Hand-Crafted Sitting Person & Question-Mark SVG Illustration (Figma 1:2928) */}
              <div className="lg:col-span-5">
                <p className="font-wix-text text-[11px] font-bold uppercase tracking-[1.32px] text-[#f6b47d]">
                  Common questions
                </p>
                <h2 className="mt-3 font-wix-display text-[2.25rem] font-medium leading-[1.1] text-white sm:text-[2.85rem]">
                  Frequently asked questions
                </h2>
                <p className="mt-4 max-w-sm font-wix-text text-[14px] leading-[1.7] text-[#c9c3d5]">
                  Calm, honest answers before you book your first conversation.
                </p>
              </div>

              {/* Right Column: Clean FAQ Accordion List (Figma 1:2931) */}
              <div className="divide-y divide-white/15 lg:col-span-7">
                {FAQS.map((item, idx) => {
                  const open = openFaq === idx;
                  return (
                    <div key={item.q} className="py-5 first:pt-2">
                      <button
                        type="button"
                        onClick={() => setOpenFaq(open ? -1 : idx)}
                        aria-expanded={open}
                        className="flex w-full items-center justify-between gap-4 text-left"
                      >
                        <span className="font-wix-display text-[18px] font-medium leading-[1.35] text-white sm:text-[19.5px]">
                          {item.q}
                        </span>
                        <ChevronDown
                          className={`h-5 w-5 shrink-0 text-[#f6b47d] transition-transform duration-300 ${
                            open ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      <AnimatePresence initial={false}>
                        {open && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={FIGMA_EASE_OUT_300}
                            className="overflow-hidden"
                          >
                            <p className="mt-3.5 max-w-[480px] font-wix-text text-[14px] leading-[1.68] text-[#c9c3d5]">
                              {item.a}
                            </p>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </motion.section>

        {/* =====================================================================
            12. FINAL CTA (Figma 1:3167 / 1:3671 — 1280x343)
           ===================================================================== */}
        <motion.section
          initial={rm ? false : { opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.15 }}
          transition={FIGMA_EASE_OUT_500}
          className="flex min-h-[240px] sm:min-h-[343px] items-center justify-center px-6 py-10 sm:py-16 text-center sm:px-10"
          style={{
            backgroundImage:
              'linear-gradient(165deg, rgb(238, 230, 255) 0%, rgb(248, 213, 194) 100%)',
          }}
        >
          <div className="mx-auto max-w-[868px]">
            <p className="font-wix-text text-[11px] font-bold uppercase tracking-[1.36px] text-[#765c9c]">
              A gentle place to begin
            </p>
            <h2 className="mt-3.5 font-wix-display text-[2.25rem] font-medium leading-[1.1] tracking-[-0.03em] text-[#29253a] sm:text-[3.35rem]">
              Your first step doesn&rsquo;t have to be a big one.
            </h2>
            <p className="mt-3.5 font-wix-text text-[18px] text-[#686579]">
              Sometimes, it can simply be a conversation.
            </p>
            <div className="mt-8">
              <FigmaPrimaryLink href="/book" label="Start a conversation" reducedMotion={rm} />
            </div>
          </div>
        </motion.section>
      </div>
    </>
  );
}
