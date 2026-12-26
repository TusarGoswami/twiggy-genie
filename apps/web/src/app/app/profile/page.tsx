"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Navbar } from "@/components/Navbar";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const DIETS = ["veg", "jain", "eggetarian", "nonveg"];
const ALLERGENS = [
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
];

export default function ProfilePage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState("");
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [tokenName, setTokenName] = useState("Cursor");
  const [newToken, setNewToken] = useState<string | null>(null);
  const [tokens, setTokens] = useState<
    Array<{ name: string; expiresAt: string; createdAt: string }>
  >([]);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/profile");
        if (res.status === 401) {
          router.push("/login");
          return;
        }
        const data = await res.json();
        setCity(data.profile.city);
        setAddress(data.profile.address);
        setDiet(data.profile.diet);
        setAllergens(data.profile.allergens ?? []);
        setBudget(
          data.profile.defaultBudget ? String(data.profile.defaultBudget) : "",
        );

        const tokRes = await fetch("/api/profile/tokens");
        if (tokRes.ok) {
          const tData = await tokRes.json();
          setTokens(tData.tokens ?? []);
        }
      } catch {
        setError("Could not load profile.");
      } finally {
        setLoading(false);
      }
    })();
  }, [router]);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a],
    );
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedMsg(null);
    setError(null);
    const res = await fetch("/api/profile", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        city,
        address: address.trim(),
        diet,
        allergens,
        defaultBudget: budget ? Number(budget) : null,
      }),
    });
    if (!res.ok) {
      setError("Could not update profile.");
      return;
    }
    setSavedMsg("Profile updated.");
  };

  const createToken = async () => {
    setError(null);
    const res = await fetch("/api/profile/tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: tokenName.trim() || "MCP Client" }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError("Could not create token.");
      return;
    }
    setNewToken(data.token);
    setTokens((prev) => [
      { name: data.name, expiresAt: data.expiresAt, createdAt: new Date().toISOString() },
      ...prev,
    ]);
  };

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  };

  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
      <Navbar authenticated={true} />
      <main id="main-content" className="mx-auto max-w-3xl px-4 py-10 space-y-8">
        <div className="flex items-center justify-between">
          <h1 className="heading-3">Profile and MCP setup</h1>
          <button
            type="button"
            onClick={logout}
            className="button-sm rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
          >
            Log out
          </button>
        </div>

        {loading ? (
          <div className="h-40 animate-pulse rounded-2xl bg-[var(--bg-surface)]" />
        ) : (
          <>
            <form
              onSubmit={saveProfile}
              className="space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6"
            >
              <h2 className="heading-5">Dietary profile and address</h2>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="title-4 block" htmlFor="p-city">
                    City
                  </label>
                  <select
                    id="p-city"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] px-3 py-2 body-6"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="title-4 block" htmlFor="p-diet">
                    Diet
                  </label>
                  <select
                    id="p-diet"
                    value={diet}
                    onChange={(e) => setDiet(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] px-3 py-2 body-6"
                  >
                    {DIETS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="title-4 block" htmlFor="p-address">
                  Delivery address
                </label>
                <input
                  id="p-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] px-3 py-2 body-6"
                />
              </div>

              <div>
                <span className="title-4 block">Allergens</span>
                <div className="mt-2 flex flex-wrap gap-2">
                  {ALLERGENS.map((a) => {
                    const selected = allergens.includes(a);
                    return (
                      <button
                        key={a}
                        type="button"
                        onClick={() => toggleAllergen(a)}
                        className={`caption-4 rounded-lg border px-2.5 py-1 ${
                          selected
                            ? "border-[var(--bg-accent)] bg-[var(--bg-accent)] text-[var(--text-on-accent)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-page)] text-[var(--text-secondary)]"
                        }`}
                      >
                        {a.replace("_", " ")}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="title-4 block" htmlFor="p-budget">
                  Default budget in ₹
                </label>
                <input
                  id="p-budget"
                  type="number"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] px-3 py-2 body-6"
                />
              </div>

              {savedMsg && <p className="body-6 text-green-400">{savedMsg}</p>}
              {error && <p className="body-6 text-red-400">{error}</p>}

              <button
                type="submit"
                className="button-md rounded-xl bg-[var(--bg-accent)] px-3 py-2 text-[var(--text-on-accent)]"
              >
                Save profile
              </button>
            </form>

            <section className="space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
              <h2 className="heading-5">Connect an MCP client</h2>
              <p className="body-6 text-[var(--text-secondary)]">
                Generate a personal bearer token and add the `/mcp` endpoint to
                Cursor, Claude Desktop or MCP Inspector.
              </p>

              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={tokenName}
                  onChange={(e) => setTokenName(e.target.value)}
                  placeholder="Client name"
                  className="body-6 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] px-3 py-2"
                />
                <button
                  type="button"
                  onClick={createToken}
                  className="button-sm rounded-xl bg-[var(--bg-accent)] px-3 py-2 text-[var(--text-on-accent)]"
                >
                  Create MCP token
                </button>
              </div>

              {newToken && (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] p-4">
                  <p className="caption-3">Copy this token now (shown once)</p>
                  <p className="mt-1 break-all font-mono text-xs">{newToken}</p>
                </div>
              )}

              <pre className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] p-4 font-mono text-xs text-[var(--text-secondary)]">
{`{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://YOUR_BACKEND_URL/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_TOKEN"
      }
    }
  }
}`}
              </pre>

              {tokens.length > 0 && (
                <ul className="space-y-2">
                  {tokens.map((t, idx) => (
                    <li
                      key={idx}
                      className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-page)] px-3 py-2"
                    >
                      <span className="body-5">{t.name}</span>
                      <span className="caption-5 font-mono text-[var(--text-muted)]">
                        Expires {new Date(t.expiresAt).toLocaleDateString()}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
