import Link from "next/link";
import { CheckCircle, ShieldCheck, Clock, Sparkle } from "@phosphor-icons/react/dist/ssr";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { ScrollReveal } from "@/components/ScrollReveal";
import { TaglineReveal } from "@/components/TaglineReveal";

const faqs = [
  {
    q: "Is this a real food delivery service?",
    a: "No. Twiggy Genie is a demo with 120 restaurants, 3,000 dishes, simulated order stages and no real payment.",
  },
  {
    q: "How does Genie enforce allergies and diets?",
    a: "A shared policy module checks every dish against your profile diet, profile allergens and any allergies mentioned in chat during search, menu viewing, cart updates and order placement.",
  },
  {
    q: "Can Genie place an order without asking me?",
    a: "No. Genie does not have access to place orders on its own. Your order is placed only after you click Confirm or reply yes to the pending preview.",
  },
  {
    q: "What happens for orders above ₹2,000?",
    a: "The server requires a second confirmation and exact total acknowledgement before creating the order.",
  },
  {
    q: "Can I connect Claude, Cursor or another MCP client?",
    a: "Yes. Sign in, open your profile page, create a personal bearer token and point your MCP client to the /mcp endpoint.",
  },
  {
    q: "Can an MCP client change my delivery address?",
    a: "No. Your delivery address and dietary profile can only be edited from your web profile page.",
  },
];

export default function LandingPage() {
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.a,
      },
    })),
  };

  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
      <Navbar authenticated={false} />

      <main id="main-content">
        {/* Hero */}
        <section className="mx-auto max-w-5xl px-4 pb-16 pt-20">
          <div className="max-w-[680px] space-y-6">
            <h1 className="heading-1 hero-gradient-text">
              Food that fits your diet,
              <br />
              ordered by chat
            </h1>
            <p className="body-3 max-w-[680px] text-[var(--text-secondary)]">
              Tell Genie your budget, time and allergies. It builds the cart and
              waits for your yes.
            </p>
            <div className="pt-2">
              <Link
                href="/signup"
                className="button-md inline-flex items-center justify-center rounded-xl bg-[var(--bg-accent)] px-3 py-2 text-[var(--text-on-accent)] transition-transform duration-300 ease-genie hover:scale-[1.02] active:scale-[0.98]"
              >
                Start your order
              </Link>
            </div>
            <p className="caption-1 text-[var(--text-muted)]">
              Demo catalogue of 120 restaurants and 3,000 dishes in 6 cities
            </p>
          </div>
        </section>

        {/* Problem & Solution */}
        <ScrollReveal>
          <section className="mx-auto max-w-5xl px-4 py-16">
            <div className="grid gap-6 md:grid-cols-2">
              <article className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
                <p className="caption-3 uppercase tracking-wider text-[var(--text-muted)]">
                  The problem
                </p>
                <h2 className="heading-5 mt-3">
                  Menus hide allergens and chat assistants guess
                </h2>
                <p className="body-6 mt-3 text-[var(--text-secondary)]">
                  Scrolling through dozens of menus to check Jain rules, nut
                  traces and delivery times wastes time. Letting an AI order
                  without code checks risks unsafe dishes and surprise totals.
                </p>
              </article>
              <article className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
                <p className="caption-3 uppercase tracking-wider text-[var(--text-muted)]">
                  The solution
                </p>
                <h2 className="heading-5 mt-3">
                  Policy rules enforced in code before every cart change
                </h2>
                <p className="body-6 mt-3 text-[var(--text-secondary)]">
                  Genie uses the same authenticated MCP tools as external
                  assistants. Every search, menu, cart update and order preview
                  passes server checks and waits for your explicit confirmation.
                </p>
              </article>
            </div>
          </section>
        </ScrollReveal>

        {/* Benefits */}
        <ScrollReveal>
          <section className="mx-auto max-w-5xl px-4 py-16">
            <h2 className="heading-3">Built for safe ordering</h2>
            <div className="mt-8 grid gap-6 sm:grid-cols-3">
              <article className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
                <ShieldCheck size={24} className="text-[var(--text-primary)]" />
                <h3 className="title-2 mt-4">Allergen and diet locks</h3>
                <p className="body-6 mt-2 text-[var(--text-secondary)]">
                  Veg, Jain, eggetarian and allergen rules block unsafe dishes at
                  search, menu, cart and checkout.
                </p>
              </article>
              <article className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
                <Clock size={24} className="text-[var(--text-primary)]" />
                <h3 className="title-2 mt-4">Real ETA and budget caps</h3>
                <p className="body-6 mt-2 text-[var(--text-secondary)]">
                  Delivery estimates combine kitchen prep time with distance from
                  your saved address, and previews reject totals above your
                  stated budget.
                </p>
              </article>
              <article className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
                <CheckCircle size={24} className="text-[var(--text-primary)]" />
                <h3 className="title-2 mt-4">Explicit confirmation</h3>
                <p className="body-6 mt-2 text-[var(--text-secondary)]">
                  Nothing is placed until you confirm the preview. Orders above
                  ₹2,000 require a second confirmation.
                </p>
              </article>
            </div>
          </section>
        </ScrollReveal>

        {/* Mandatory Tagline Reveal */}
        <TaglineReveal />

        {/* How it works */}
        <ScrollReveal>
          <section className="mx-auto max-w-5xl px-4 py-16">
            <h2 className="heading-3">How it works</h2>
            <div className="mt-8 grid gap-6 sm:grid-cols-3">
              <article className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
                <span className="caption-3 font-mono text-[var(--text-muted)]">
                  01
                </span>
                <h3 className="title-2 mt-3">Set your profile once</h3>
                <p className="body-6 mt-2 text-[var(--text-secondary)]">
                  Save your city, address, diet, allergens and optional default
                  budget.
                </p>
              </article>
              <article className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
                <span className="caption-3 font-mono text-[var(--text-muted)]">
                  02
                </span>
                <h3 className="title-2 mt-3">Chat with Genie or via MCP</h3>
                <p className="body-6 mt-2 text-[var(--text-secondary)]">
                  Ask for spicy, fast or budget meals. Adjust quantities or swap
                  items across turns.
                </p>
              </article>
              <article className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
                <span className="caption-3 font-mono text-[var(--text-muted)]">
                  03
                </span>
                <h3 className="title-2 mt-3">Review preview and confirm</h3>
                <p className="body-6 mt-2 text-[var(--text-secondary)]">
                  Inspect the exact total and ETA, click Confirm and track the
                  simulated order live.
                </p>
              </article>
            </div>
          </section>
        </ScrollReveal>

        {/* Example Conversation */}
        <ScrollReveal>
          <section className="mx-auto max-w-5xl px-4 py-16">
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
              <div className="flex items-center gap-2">
                <Sparkle size={20} />
                <h2 className="heading-5">Example conversation</h2>
              </div>
              <div className="mt-6 space-y-4">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
                  <p className="caption-3 text-[var(--text-muted)]">You</p>
                  <p className="body-3 mt-1">
                    Order something spicy under ₹300 that arrives in 30 minutes,
                    no peanuts.
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] p-4">
                  <p className="caption-3 font-mono text-[var(--text-muted)]">
                    Tools: search_restaurants → add_to_cart → preview_order
                  </p>
                  <p className="body-3 mt-2">
                    I added 1 Mysore Masala Dosa from Chaat Hub 1 for ₹243
                    (spice level 4, peanut free, 24 min ETA to Bengaluru City
                    Centre). Reply yes or click Confirm to place the order.
                  </p>
                </div>
              </div>
            </div>
          </section>
        </ScrollReveal>

        {/* FAQ */}
        <ScrollReveal>
          <section className="mx-auto max-w-5xl px-4 py-16">
            <h2 className="heading-3">Questions and answers</h2>
            <div className="mt-8 grid gap-4 md:grid-cols-2">
              {faqs.map((item) => (
                <article
                  key={item.q}
                  className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6"
                >
                  <h3 className="title-3 text-[var(--text-primary)]">
                    {item.q}
                  </h3>
                  <p className="body-6 mt-2 text-[var(--text-secondary)]">
                    {item.a}
                  </p>
                </article>
              ))}
            </div>
          </section>
        </ScrollReveal>

        {/* Final CTA */}
        <ScrollReveal>
          <section className="mx-auto max-w-5xl px-4 pb-24 pt-8">
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center">
              <h2 className="heading-3">Ready to test safe chat ordering</h2>
              <p className="body-3 mx-auto mt-3 max-w-[560px] text-[var(--text-secondary)]">
                Create a demo account in seconds. Simulated orders only, with no
                payment required.
              </p>
              <div className="mt-6">
                <Link
                  href="/signup"
                  className="button-md inline-flex items-center justify-center rounded-xl bg-[var(--bg-accent)] px-3 py-2 text-[var(--text-on-accent)] transition-transform duration-300 ease-genie hover:scale-[1.02] active:scale-[0.98]"
                >
                  Start your order
                </Link>
              </div>
            </div>
          </section>
        </ScrollReveal>
      </main>

      <Footer />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />
    </div>
  );
}
