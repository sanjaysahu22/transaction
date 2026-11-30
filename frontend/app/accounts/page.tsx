"use client";

import { useMemo, useState } from "react";
import { useLedger } from "@/components/ledger-provider";
import { Bar, Card, EmptyState, Pill, SectionTitle, Spinner } from "@/components/ui";
import { formatPaise, formatRelative, initials, shortId } from "@/lib/format";

export default function AccountsPage() {
  const {
    users,
    summaries,
    activeUserId,
    setActiveUserId,
    loadingUsers,
    usersError,
    refreshUsers,
    createUser,
    seedDemo,
  } = useLedger();

  const [form, setForm] = useState({ name: "", email: "" });
  const [creating, setCreating] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const maxBalance = useMemo(
    () => users.reduce((max, user) => Math.max(max, user.balance_subunits), 0),
    [users],
  );

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim() || !form.email.trim()) return;
    setCreating(true);
    const result = await createUser({ name: form.name.trim(), email: form.email.trim() });
    setCreating(false);
    if (result.ok) {
      setForm({ name: "", email: "" });
      setMessage({ tone: "ok", text: "Account created." });
    } else {
      setMessage({ tone: "error", text: result.message ?? "Failed to create account." });
    }
  };

  const handleSeed = async () => {
    setSeeding(true);
    const result = await seedDemo();
    setSeeding(false);
    setMessage(
      result.ok
        ? { tone: "ok", text: "Demo accounts and transactions seeded." }
        : { tone: "error", text: result.message ?? "Seeding failed." },
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-100">Accounts</h1>
          <p className="mt-1 text-sm text-slate-400">
            Choose the acting identity, inspect balances and open new accounts.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => void refreshUsers()}
            disabled={loadingUsers}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-50"
          >
            {loadingUsers ? <Spinner /> : null}
            Refresh
          </button>
          <button
            onClick={handleSeed}
            disabled={seeding}
            className="rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-500 disabled:opacity-50"
          >
            {seeding ? "Seeding…" : "Seed demo data"}
          </button>
        </div>
      </div>

      {usersError ? (
        <div className="rounded-xl border border-rose-800/60 bg-rose-950/40 px-4 py-3 text-xs text-rose-300">
          {usersError}
        </div>
      ) : null}
      {message ? (
        <div
          className={`rounded-xl border px-4 py-3 text-xs ${
            message.tone === "ok"
              ? "border-emerald-800/60 bg-emerald-950/40 text-emerald-300"
              : "border-rose-800/60 bg-rose-950/40 text-rose-300"
          }`}
        >
          {message.text}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="flex flex-col gap-6 xl:col-span-2">
          <Card>
            <SectionTitle
              title="Account directory"
              hint={`${users.length} account${users.length === 1 ? "" : "s"} in this sandbox`}
              icon={
                <svg className="h-4 w-4 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a4 4 0 00-4-4h-1M9 20H4v-2a4 4 0 014-4h1m9-6a4 4 0 11-8 0 4 4 0 018 0zM3 8a3 3 0 116 0 3 3 0 01-6 0z" />
                </svg>
              }
            />
            {users.length === 0 ? (
              <div className="mt-4">
                <EmptyState
                  title="No accounts yet"
                  message="Create your first account or seed the demo dataset to start moving money."
                />
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                {users.map((user) => {
                  const summary = summaries[user.id];
                  const selected = activeUserId === user.id;
                  return (
                    <button
                      key={user.id}
                      onClick={() => setActiveUserId(user.id)}
                      className={`rounded-xl border p-4 text-left transition-all ${
                        selected
                          ? "border-blue-500/60 bg-blue-600/10 ring-1 ring-blue-500/30"
                          : "border-slate-800 bg-slate-950/40 hover:border-slate-700 hover:bg-slate-900/50"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-tr from-blue-600/70 to-indigo-500/70 text-[11px] font-bold text-white">
                            {initials(user.name)}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-slate-100">{user.name}</p>
                            <p className="truncate text-[10px] text-slate-500">{user.email}</p>
                          </div>
                        </div>
                        {selected ? <Pill tone="blue">acting</Pill> : null}
                      </div>

                      <div className="mt-3 flex items-end justify-between gap-3">
                        <div>
                          <p className="text-[9px] font-bold uppercase tracking-wider text-slate-500">
                            Balance
                          </p>
                          <p className="text-base font-bold tabular-nums text-emerald-300">
                            {formatPaise(user.balance_subunits)}
                          </p>
                        </div>
                        <div className="text-right text-[10px] text-slate-500">
                          <p>{summary?.transaction_count ?? 0} transactions</p>
                          <p>active {formatRelative(summary?.last_transaction_at)}</p>
                        </div>
                      </div>

                      <div className="mt-3">
                        <Bar value={user.balance_subunits} max={maxBalance} tone={selected ? "blue" : "emerald"} />
                      </div>
                      <p className="mt-2 font-mono text-[9px] text-slate-600">{shortId(user.id)}</p>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>
        </div>

        <Card className="h-fit">
          <SectionTitle
            title="Create account"
            hint="Opens with the demo starting balance"
            icon={
              <svg className="h-4 w-4 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
              </svg>
            }
          />
          <form onSubmit={handleCreate} className="mt-4 space-y-3">
            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Full name
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Satoshi Nakamoto"
                value={form.name}
                onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none transition-all focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Email address
              </label>
              <input
                type="email"
                required
                placeholder="satoshi@bitcoin.org"
                value={form.email}
                onChange={(event) => setForm((prev) => ({ ...prev, email: event.target.value }))}
                className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none transition-all focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
              />
            </div>
            <button
              type="submit"
              disabled={creating}
              className="w-full rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
            >
              {creating ? "Creating…" : "Create account"}
            </button>
          </form>
        </Card>
      </div>
    </div>
  );
}
