"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useLedger } from "@/components/ledger-provider";
import { Bar, Card, EmptyState, Pill, SectionTitle, Spinner, StatCard } from "@/components/ui";
import { formatDateTime, formatPaise, initials, shortId } from "@/lib/format";
import type { TransactionItem } from "@/lib/types";

export default function OverviewPage() {
  const {
    users,
    summaries,
    summariesLoading,
    activeUser,
    activeUserId,
    loadingUsers,
    usersError,
    refreshUsers,
    seedDemo,
    api,
  } = useLedger();

  const [recent, setRecent] = useState<TransactionItem[]>([]);
  const [recentLoading, setRecentLoading] = useState(false);
  const [seeding, setSeeding] = useState(false);

  useEffect(() => {
    if (!activeUserId) {
      setRecent([]);
      return;
    }
    let cancelled = false;
    setRecentLoading(true);
    void api("GET", `/transactions/${activeUserId}`, {
      query: { page: 1, page_size: 6 },
    }).then((result) => {
      if (cancelled) return;
      setRecent(
        result.ok && result.data?.success
          ? result.data.data.transactions ?? []
          : [],
      );
      setRecentLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [activeUserId, api]);

  const stats = useMemo(() => {
    const list = Object.values(summaries);
    const balance = users.reduce((sum, user) => sum + user.balance_subunits, 0);
    const transactions = list.reduce((sum, item) => sum + item.transaction_count, 0);
    const volume = list.reduce((sum, item) => sum + item.total_debited, 0);
    return {
      balance,
      transactions,
      volume,
      average: transactions > 0 ? Math.round(volume / transactions) : 0,
    };
  }, [users, summaries]);

  const topAccounts = useMemo(
    () => [...users].sort((a, b) => b.balance_subunits - a.balance_subunits).slice(0, 6),
    [users],
  );
  const maxBalance = topAccounts[0]?.balance_subunits ?? 0;

  const topScores = useMemo(
    () =>
      Object.values(summaries)
        .sort((a, b) => b.ranking_score - a.ranking_score)
        .slice(0, 5),
    [summaries],
  );

  const handleSeed = async () => {
    setSeeding(true);
    const result = await seedDemo();
    setSeeding(false);
    if (!result.ok) alert(result.message);
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-100">Overview</h1>
          <p className="mt-1 text-sm text-slate-400">
            Live snapshot of every account, transfer and balance in the sandbox.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void refreshUsers()}
            disabled={loadingUsers}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-50"
          >
            {loadingUsers ? <Spinner /> : null}
            Refresh
          </button>
          <Link
            href="/transactions"
            className="rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white shadow-lg shadow-blue-950/50 transition-colors hover:bg-blue-500"
          >
            New transfer
          </Link>
        </div>
      </div>

      {usersError ? (
        <div className="rounded-xl border border-rose-800/60 bg-rose-950/40 px-4 py-3 text-xs text-rose-300">
          {usersError}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard
          label="Total balance"
          value={formatPaise(stats.balance)}
          hint={`${users.length} open account${users.length === 1 ? "" : "s"}`}
          tone="emerald"
        />
        <StatCard
          label="Volume settled"
          value={formatPaise(stats.volume)}
          hint="Sum of all debits"
          tone="blue"
        />
        <StatCard
          label="Transactions"
          value={stats.transactions.toLocaleString()}
          hint="Across all accounts"
          tone="violet"
        />
        <StatCard
          label="Average ticket"
          value={formatPaise(stats.average)}
          hint="Volume ÷ transactions"
          tone="amber"
        />
      </div>

      {users.length === 0 && !loadingUsers ? (
        <Card>
          <EmptyState
            title="No accounts yet"
            message="Create accounts or seed the demo dataset to populate balances, transactions and rankings."
            action={
              <div className="flex gap-2">
                <button
                  onClick={handleSeed}
                  disabled={seeding}
                  className="rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {seeding ? "Seeding…" : "Seed demo data"}
                </button>
                <Link
                  href="/accounts"
                  className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                >
                  Open accounts
                </Link>
              </div>
            }
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <div className="flex flex-col gap-6 xl:col-span-2">
            <Card>
              <SectionTitle
                title="Balance distribution"
                hint="Largest holders first"
                icon={
                  <svg className="h-4 w-4 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6m6 0h4m-4 0a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V5z" />
                  </svg>
                }
                action={
                  <Link href="/accounts" className="text-[11px] font-semibold text-blue-400 hover:text-blue-300">
                    Manage →
                  </Link>
                }
              />
              <div className="mt-4 space-y-3">
                {topAccounts.map((user) => (
                  <Link
                    key={user.id}
                    href="/accounts"
                    className="block rounded-xl border border-slate-800/70 bg-slate-950/40 p-3 transition-colors hover:border-slate-700 hover:bg-slate-900/60"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-tr from-blue-600/70 to-indigo-500/70 text-[11px] font-bold text-white">
                          {initials(user.name)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-slate-200">{user.name}</p>
                          <p className="truncate font-mono text-[10px] text-slate-500">{shortId(user.id)}</p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-xs font-bold tabular-nums text-emerald-300">
                          {formatPaise(user.balance_subunits)}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {summaries[user.id]?.transaction_count ?? 0} tx
                        </p>
                      </div>
                    </div>
                    <div className="mt-2">
                      <Bar value={user.balance_subunits} max={maxBalance} tone="emerald" />
                    </div>
                  </Link>
                ))}
              </div>
            </Card>

            <Card>
              <SectionTitle
                title="Recent activity"
                hint={
                  activeUser
                    ? `Latest entries for ${activeUser.name}`
                    : "Select an acting account to see its ledger"
                }
                icon={
                  <svg className="h-4 w-4 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                }
                action={
                  <Link href="/transactions" className="text-[11px] font-semibold text-blue-400 hover:text-blue-300">
                    Full ledger →
                  </Link>
                }
              />
              <div className="mt-4 divide-y divide-slate-800/80 overflow-hidden rounded-xl border border-slate-800 bg-slate-950/50">
                {recentLoading ? (
                  <p className="py-8 text-center text-xs italic text-slate-500">Loading activity…</p>
                ) : recent.length === 0 ? (
                  <p className="py-8 text-center text-xs italic text-slate-500">
                    {activeUserId ? "No transactions yet." : "No acting account selected."}
                  </p>
                ) : (
                  recent.map((tx) => (
                    <div key={tx.id} className="flex items-center justify-between gap-3 px-3 py-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            tx.transaction_type === "credit" ? "bg-emerald-400" : "bg-rose-400"
                          }`}
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold capitalize text-slate-200">
                            {tx.transaction_type}
                            <span className="ml-2 font-mono text-[10px] font-normal text-slate-500">
                              → {shortId(tx.receiver_id)}
                            </span>
                          </p>
                          <p className="truncate text-[10px] text-slate-500">
                            {formatDateTime(tx.created_at)}
                            {tx.metadata?.note ? ` · “${tx.metadata.note}”` : ""}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 font-mono text-xs font-bold ${
                          tx.transaction_type === "credit" ? "text-emerald-300" : "text-rose-300"
                        }`}
                      >
                        {tx.transaction_type === "credit" ? "+" : "−"}
                        {formatPaise(tx.amount_subunits, tx.currency)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>

          <div className="flex flex-col gap-6">
            <Card>
              <SectionTitle
                title="Ranking snapshot"
                hint="Transaction volume + frequency score"
                icon={
                  <svg className="h-4 w-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4M7.8 4.7A3.4 3.4 0 009.8 3.9a3.4 3.4 0 014.4 0 3.4 3.4 0 001.9.8 3.4 3.4 0 013.2 3.2 3.4 3.4 0 00.8 1.9 3.4 3.4 0 010 4.4 3.4 3.4 0 00-.8 1.9 3.4 3.4 0 01-3.2 3.2 3.4 3.4 0 00-1.9.8 3.4 3.4 0 01-4.4 0 3.4 3.4 0 00-1.9-.8 3.4 3.4 0 01-3.2-3.2 3.4 3.4 0 00-.8-1.9 3.4 3.4 0 010-4.4 3.4 3.4 0 00.8-1.9 3.4 3.4 0 013.2-3.2z" />
                  </svg>
                }
                action={
                  <Link href="/leaderboard" className="text-[11px] font-semibold text-blue-400 hover:text-blue-300">
                    View all →
                  </Link>
                }
              />
              <ol className="mt-4 space-y-2">
                {topScores.length === 0 ? (
                  <li className="py-6 text-center text-xs italic text-slate-500">
                    {summariesLoading ? "Calculating scores…" : "No scores yet."}
                  </li>
                ) : (
                  topScores.map((entry, index) => {
                    const user = users.find((item) => item.id === entry.user_id);
                    return (
                      <li
                        key={entry.user_id}
                        className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/60 bg-slate-950/40 px-3 py-2"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 text-[10px] font-bold text-slate-300">
                            {index + 1}
                          </span>
                          <span className="truncate text-xs text-slate-300">
                            {user?.name ?? shortId(entry.user_id)}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] font-semibold text-amber-300">
                          {entry.ranking_score.toLocaleString()}
                        </span>
                      </li>
                    );
                  })
                )}
              </ol>
            </Card>

            <Card>
              <SectionTitle
                title="Quick actions"
                icon={
                  <svg className="h-4 w-4 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                  </svg>
                }
              />
              <div className="mt-4 grid grid-cols-2 gap-2">
                <Link
                  href="/transactions"
                  className="rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-3 text-center text-[11px] font-semibold text-slate-200 transition-colors hover:border-blue-500/40 hover:bg-blue-600/10"
                >
                  Send money
                </Link>
                <Link
                  href="/accounts"
                  className="rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-3 text-center text-[11px] font-semibold text-slate-200 transition-colors hover:border-emerald-500/40 hover:bg-emerald-600/10"
                >
                  Create account
                </Link>
                <Link
                  href="/leaderboard"
                  className="rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-3 text-center text-[11px] font-semibold text-slate-200 transition-colors hover:border-amber-500/40 hover:bg-amber-600/10"
                >
                  Leaderboard
                </Link>
                <Link
                  href="/analytics"
                  className="rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-3 text-center text-[11px] font-semibold text-slate-200 transition-colors hover:border-violet-500/40 hover:bg-violet-600/10"
                >
                  Analytics
                </Link>
              </div>
              <button
                onClick={handleSeed}
                disabled={seeding}
                className="mt-2 w-full rounded-xl bg-indigo-600 px-3 py-2 text-[11px] font-semibold text-white transition-colors hover:bg-indigo-500 disabled:opacity-50"
              >
                {seeding ? "Seeding…" : "Seed demo data"}
              </button>
              <div className="mt-4 flex items-center justify-between rounded-xl border border-slate-800/70 bg-slate-950/40 px-3 py-2">
                <span className="text-[10px] uppercase tracking-wider text-slate-500">Acting account</span>
                <Pill tone={activeUser ? "emerald" : "slate"}>
                  {activeUser ? activeUser.name : "none"}
                </Pill>
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
