import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
      <Navbar authenticated={false} />
      <main id="main-content" className="mx-auto max-w-3xl px-4 py-16 space-y-4">
        <h1 className="heading-3">Terms of service</h1>
        <p className="body-3 text-[var(--text-secondary)]">
          Twiggy Genie is a software demo. All restaurants, dishes, prices and
          delivery ETAs are simulated from a static demo catalogue. No real
          food is prepared or delivered, and no payments are collected.
        </p>
        <Link href="/" className="title-4 inline-block underline">
          Back to home
        </Link>
      </main>
      <Footer />
    </div>
  );
}
