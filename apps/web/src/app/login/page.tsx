"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Enter a valid email address.");
      return;
    }
    if (!password) {
      setError("Enter your password.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? "Invalid email or password.");
        return;
      }
      router.push("/app");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
      <Navbar authenticated={false} />
      <main id="main-content" className="mx-auto max-w-md px-4 py-16">
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
          <h1 className="heading-4">Log in</h1>
          <p className="body-6 mt-2 text-[var(--text-secondary)]">
            Continue ordering with Genie.
          </p>

          <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
            <div>
              <label className="title-4 block" htmlFor="login-email">
                Email
              </label>
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] px-3 py-2 body-6"
              />
            </div>

            <div>
              <label className="title-4 block" htmlFor="login-password">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] px-3 py-2 body-6"
              />
            </div>

            {error && (
              <p role="alert" className="body-6 text-red-400">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="button-md w-full rounded-xl bg-[var(--bg-accent)] px-3 py-2 text-[var(--text-on-accent)] transition-transform duration-300 ease-genie active:scale-[0.98] disabled:opacity-60"
            >
              {submitting ? "Logging in..." : "Log in"}
            </button>
          </form>

          <p className="caption-2 mt-4 text-center text-[var(--text-secondary)]">
            New to Twiggy Genie?{" "}
            <Link href="/signup" className="text-[var(--text-primary)] underline">
              Start your order
            </Link>
          </p>

          <div className="mt-6 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] p-4">
            <p className="caption-3 text-[var(--text-muted)]">Demo account</p>
            <p className="caption-5 mt-1 font-mono text-[var(--text-secondary)]">
              demo@twiggygenie.in · TwiggyDemo123
            </p>
            <button
              type="button"
              onClick={() => {
                setEmail("demo@twiggygenie.in");
                setPassword("TwiggyDemo123");
                setError(null);
              }}
              className="button-sm mt-3 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            >
              Fill demo credentials
            </button>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
