/** The sign of the site: a ridge under the arc of the sky. */
export const Mark = ({ className }: { className: string }) => (
  <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
    <rect width="32" height="32" rx="9" fill="#0b121b" />
    <path
      d="M5 25 12.800 11l4.300 7.400 2.700-4.200L27 25Z"
      fill="none"
      stroke="#f3f6f9"
      strokeWidth="2.2"
      strokeLinejoin="round"
    />
    <path
      d="M7 9c4.600-3.400 13-3.600 18 0"
      pathLength="1"
      className="draw"
      fill="none"
      stroke="#38c6dc"
      strokeWidth="2.2"
      strokeLinecap="round"
    />
  </svg>
);
