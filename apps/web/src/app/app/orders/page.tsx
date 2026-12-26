"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Navbar } from "@/components/Navbar";

type OrderItem = {
  order_id: string;
  restaurant_id: string;
  items: Array<{ dishId: string; name: string; quantity: number; unitPrice: number }>;
  total: number;
  eta_minutes: number;
  status: string;
  address: string;
  placed_at: string;
};

export default function OrdersPage() {
  const router = useRouter();
  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/orders");
        if (res.status === 401) {
          router.push("/login");
          return;
        }
        const data = await res.json();
        setOrders(data.orders ?? []);
      } catch {
        setError("Could not load orders.");
      } finally {
        setLoading(false);
      }
    })();
  }, [router]);

  useEffect(() => {
    const active = orders.filter(
      (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED",
    );
    const sources = active.map((o) => {
      const es = new EventSource(`/api/orders/${o.order_id}/stream`);
      es.addEventListener("status", (evt) => {
        const updated = JSON.parse((evt as MessageEvent).data) as {
          order_id: string;
          status: string;
          eta_minutes: number;
        };
        setOrders((prev) =>
          prev.map((item) =>
            item.order_id === updated.order_id
              ? {
                  ...item,
                  status: updated.status,
                  eta_minutes: updated.eta_minutes,
                }
              : item,
          ),
        );
      });
      return es;
    });

    return () => {
      sources.forEach((s) => s.close());
    };
  }, [orders.length]);

  const handleCancel = async (orderId: string) => {
    setError(null);
    const res = await fetch(`/api/orders/${orderId}/cancel`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message ?? "Could not cancel order.");
      return;
    }
    setOrders((prev) =>
      prev.map((o) =>
        o.order_id === orderId ? { ...o, status: "CANCELLED" } : o,
      ),
    );
  };

  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
      <Navbar authenticated={true} />
      <main id="main-content" className="mx-auto max-w-4xl px-4 py-10">
        <h1 className="heading-3">Your orders</h1>
        <p className="body-6 mt-2 text-[var(--text-secondary)]">
          Live simulated order status updates over SSE.
        </p>

        {error && (
          <p role="alert" className="body-6 mt-4 text-red-400">
            {error}
          </p>
        )}

        {loading ? (
          <div className="mt-6 space-y-3">
            <div className="h-24 animate-pulse rounded-2xl bg-[var(--bg-surface)]" />
          </div>
        ) : orders.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
            <p className="body-6 text-[var(--text-secondary)]">
              No orders yet. Start a chat with Genie to place a simulated order.
            </p>
          </div>
        ) : (
          <div className="mt-6 space-y-4">
            {orders.map((o) => (
              <article
                key={o.order_id}
                className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="caption-3 font-mono text-[var(--text-muted)]">
                      {o.order_id}
                    </p>
                    <p className="title-3 mt-1">
                      {o.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="caption-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-mono">
                      {o.status}
                    </span>
                    <p className="title-3 mt-2 font-mono">₹{o.total}</p>
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
                  <p className="caption-2 text-[var(--text-secondary)]">
                    ETA {o.eta_minutes} min · {o.address}
                  </p>
                  {(o.status === "PLACED" || o.status === "ACCEPTED") && (
                    <button
                      type="button"
                      onClick={() => handleCancel(o.order_id)}
                      className="button-sm rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-page)] px-3 py-1.5 hover:bg-[var(--bg-elevated)]"
                    >
                      Cancel order
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
