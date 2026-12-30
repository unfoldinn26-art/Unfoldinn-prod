'use client';

/**
 * Handcrafted editorial SVG illustrations for the 5 mentoring outcomes
 * ("What can change through mentoring?").
 * Uses brand plum, lavender, burnt amber, and champagne gold so every
 * illustration looks intentional and crisp in both Light and Dark mode.
 */
export function OutcomeIllustration({ id, className = 'h-12 w-12' }) {
  switch (id) {
    case '01': // Clarity — Prism lens turning scattered lines into one focused golden beam
      return (
        <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" className={className}>
          <rect
            x="4"
            y="4"
            width="40"
            height="40"
            rx="14"
            className="fill-[#f5f0ff] dark:fill-[#2a2240]"
          />
          <path
            d="M11 17L19 24M11 24H19M11 31L19 24"
            className="stroke-[#9692af] dark:stroke-[#9a8fc2]"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
          <path
            d="M23 13L33 24L23 35L18.5 24L23 13Z"
            className="fill-[#29253a]/10 stroke-[#29253a] dark:fill-[#f6b47d]/20 dark:stroke-[#f6b47d]"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          <path
            d="M33 24H39"
            stroke="#e39a5d"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <circle cx="38" cy="24" r="2.2" fill="#ffe79a" stroke="#e39a5d" strokeWidth="1.2" />
        </svg>
      );

    case '02': // Confidence — Rising sun arch over steady grounded steps
      return (
        <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" className={className}>
          <rect
            x="4"
            y="4"
            width="40"
            height="40"
            rx="14"
            className="fill-[#fff6ea] dark:fill-[#312538]"
          />
          <path
            d="M14 29C14 23.477 18.477 19 24 19C29.523 19 34 23.477 34 29"
            fill="#ffe79a"
            fillOpacity="0.65"
            stroke="#e39a5d"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
          <path
            d="M24 12V15M15.5 16L17.5 18M32.5 16L30.5 18"
            stroke="#e39a5d"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
          <path
            d="M11 29H37"
            className="stroke-[#29253a] dark:stroke-[#e5dfef]"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path
            d="M15 33.5H33M19 37H29"
            className="stroke-[#765c9c] dark:stroke-[#c7b1ea]"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      );

    case '03': // Exposure — Open arched window portal revealing wider horizons
      return (
        <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" className={className}>
          <rect
            x="4"
            y="4"
            width="40"
            height="40"
            rx="14"
            className="fill-[#f5f0ff] dark:fill-[#26203d]"
          />
          <path
            d="M16 35V22C16 17.582 19.582 14 24 14C28.418 14 32 17.582 32 22V35"
            className="fill-[#e39a5d]/18 stroke-[#29253a] dark:fill-[#f6b47d]/20 dark:stroke-[#f6b47d]"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
          <path
            d="M12 35H36"
            className="stroke-[#29253a] dark:stroke-[#e5dfef]"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
          <circle cx="26.5" cy="21.5" r="3" fill="#ffe79a" stroke="#e39a5d" strokeWidth="1.4" />
          <path
            d="M16.5 31C19.5 28 22.5 28 25 29.8C27.5 31.5 29.5 30 31.5 28.5"
            className="stroke-[#765c9c] dark:stroke-[#c7b1ea]"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      );

    case '04': // Action — Forward trajectory arc landing on a clear next milestone
      return (
        <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" className={className}>
          <rect
            x="4"
            y="4"
            width="40"
            height="40"
            rx="14"
            className="fill-[#f0f6f2] dark:fill-[#1f2d2b]"
          />
          <circle cx="14" cy="32" r="3" className="fill-[#765c9c]/30 stroke-[#765c9c] dark:stroke-[#c7b1ea]" strokeWidth="1.6" />
          <path
            d="M16.5 30C20 23.5 25.5 19.5 33.5 16.5"
            stroke="#e39a5d"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray="2.5 3.5"
          />
          <path
            d="M28.5 15.5L34.5 16L32.5 21.5"
            stroke="#e39a5d"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="23"
            y="29"
            width="13"
            height="5"
            rx="2.5"
            className="fill-[#3d734f]/20 stroke-[#3d734f] dark:fill-emerald-400/20 dark:stroke-emerald-300"
            strokeWidth="1.6"
          />
        </svg>
      );

    case '05': // Ownership — Grounded compass rose anchored in a steady ring
    default:
      return (
        <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" className={className}>
          <rect
            x="4"
            y="4"
            width="40"
            height="40"
            rx="14"
            className="fill-[#f5f0ff] dark:fill-[#2a2240]"
          />
          <circle
            cx="24"
            cy="24"
            r="12"
            className="stroke-[#765c9c]/60 dark:stroke-[#c7b1ea]/60"
            strokeWidth="1.6"
          />
          <path
            d="M24 14.5L26.8 21.2L33.5 24L26.8 26.8L24 33.5L21.2 26.8L14.5 24L21.2 21.2L24 14.5Z"
            className="fill-[#ffe79a]/80 stroke-[#29253a] dark:fill-[#f6b47d]/85 dark:stroke-[#1e1b2e]"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <circle cx="24" cy="24" r="2.2" className="fill-[#29253a] dark:fill-[#1e1b2e]" />
        </svg>
      );
  }
}
