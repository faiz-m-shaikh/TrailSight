/** Someone standing, as on a trail sign. */
export const Person = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
    <circle cx="12" cy="4.500" r="2.600" />
    <path d="M9.400 8.300h5.200c.8 0 1.300.6 1.400 1.300l.7 5.100h-2.100l-.6 7.300h-4l-.6-7.300H7.300L8 9.600c.1-.7.6-1.300 1.400-1.300z" />
  </svg>
);
