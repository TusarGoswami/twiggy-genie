import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
      <Navbar authenticated={false} />
      <main id="main-content" className="mx-auto max-w-3xl px-4 py-16 space-y-4">
        <h1 className="heading-3">Privacy policy</h1>
        <p className="body-3 text-[var(--text-secondary)]">
          Twiggy Genie is a demonstration application with simulated food
          orders and no payment processing. Account emails, dietary profiles,
          carts, chat messages and simulated orders are stored in Postgres
          solely to operate the demo experience.
        </p>
        <p className="body-3 text-[var(--text-secondary)]">
          Session cookies are HTTP only and bearer tokens are stored as SHA 256
          hashes. You may update your profile at any time on your profile page.
        </p>
        <Link href="/" className="title-4 inline-block underline">
          Back to home
        </Link>
      </main>
      <Footer />
    </div>
  );
}
