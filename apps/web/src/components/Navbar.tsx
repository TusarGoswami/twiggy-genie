"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { List, Moon, Sun, X } from "@phosphor-icons/react";
import { useState } from "react";
import { useTheme } from "./ThemeProvider";

export function Navbar({ authenticated = false }: { authenticated?: boolean }) {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();
  const [open, setOpen] = useState(false);

  const links = authenticated
    ? [
        { href: "/app", label: "Order" },
        { href: "/app/orders", label: "Orders" },
        { href: "/app/profile", label: "Profile" },
      ]
    : [
        { href: "/", label: "Home" },
        { href: "/login", label: "Log in" },
        { href: "/signup", label: "Start your order" },
      ];

  return (
    <header className="sticky top-0 z-40 px-4 pt-3">
      <nav
        aria-label="Primary"
        className="mx-auto flex w-fit max-w-full items-center gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 px-4 py-2 backdrop-blur-md"
      >
        <Link href="/" className="title-3 whitespace-nowrap text-[var(--text-primary)]">
          Twiggy Genie
        </Link>

        <div className="hidden items-center gap-4 sm:flex">
          {links.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`title-4 whitespace-nowrap transition-colors duration-300 ease-genie ${
                  active
                    ? "text-[var(--text-primary)] underline underline-offset-4"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Toggle color theme"
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] transition-transform duration-300 ease-genie hover:scale-105 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
        </button>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? "Close menu" : "Open menu"}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] transition-transform duration-300 ease-genie sm:hidden"
        >
          {open ? <X size={16} /> : <List size={16} />}
        </button>
      </nav>

      {open && (
        <div className="fixed inset-0 z-50 flex flex-col bg-[var(--bg-page)]/95 p-6 backdrop-blur-xl sm:hidden">
          <div className="flex items-center justify-between">
            <span className="title-2 text-[var(--text-primary)]">Twiggy Genie</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close menu"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
            >
              <X size={20} />
            </button>
          </div>
          <div className="mt-8 flex flex-col gap-6">
            {links.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                className="heading-5 text-[var(--text-primary)]"
              >
                {item.label}
              </Link>
            ))}
          </div>
        </div>
      )}
    </header>
  );
}
