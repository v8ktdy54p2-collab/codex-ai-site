interface CodexLogoProps {
  className?: string;
  size?: number;
}

export function CodexLogo({ className = '', size = 24 }: CodexLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="codex-grad" x1="4" y1="4" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--cx-accent-text, #38BDF8)" />
          <stop offset="100%" stopColor="var(--cx-accent-2, #2563EB)" />
        </linearGradient>
      </defs>
      <rect
        x="2"
        y="2"
        width="28"
        height="28"
        rx="8"
        fill="url(#codex-grad)"
        fillOpacity="0.14"
        stroke="url(#codex-grad)"
        strokeWidth="1.75"
      />
      <path
        d="M12.5 11L8.5 16L12.5 21"
        stroke="var(--cx-accent-text, #38BDF8)"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M19.5 11L23.5 16L19.5 21"
        stroke="var(--cx-accent-2, #60A5FA)"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M17.2 9.5L14.8 22.5"
        stroke="url(#codex-grad)"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
