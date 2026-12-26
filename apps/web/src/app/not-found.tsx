import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";

export default function NotFound() {
  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
      <Navbar authenticated={false} />
      <main id="main-content" className="mx-auto max-w-md px-4 py-24 text-center">
        <p className="caption-3 font-mono text-[var(--text-muted)]">404</p>
        <h1 className="heading-3 mt-2">Page not found</h1>
        <p className="body-3 mt-3 text-[var(--text-secondary)]">
          The page you requested does not exist.
        </p>
        <div className="mt-6">
          <Link
            href="/"
            className="button-md inline-flex rounded-xl bg-[var(--bg-accent)] px-3 py-2 text-[var(--text-on-accent)]"
          >
            Back to home
          </Link>
        </div>
      </main>
      <Footer />
    </div>
  );
}
