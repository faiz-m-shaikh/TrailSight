import Link from "next/link";

/** Opens the full terms beside the page, so that nothing being planned is lost. */
export const TermsLink = ({ className }: { className: string }) => (
  <Link href="/terms/" target="_blank" prefetch={false} className={className}>
    Terms of Use
  </Link>
);
