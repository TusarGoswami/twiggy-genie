import Link from "next/link";

export function Footer() {
  return (
    <footer className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
      <div className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-8 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="title-4 text-[var(--text-primary)]">Twiggy Genie</p>
          <p className="caption-2 text-[var(--text-muted)]">
            Demo application with simulated orders and no real payment.
          </p>
        </div>
        <div className="flex items-center gap-6">
          <Link
            href="/privacy"
            className="caption-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Privacy
          </Link>
          <Link
            href="/terms"
            className="caption-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Terms
          </Link>
        </div>
      </div>
    </footer>
  );
}
