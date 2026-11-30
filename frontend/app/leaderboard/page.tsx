"use client";

import { useCallback, useEffect, useState } from "react";
import { useLedger } from "@/components/ledger-provider";
import { Card, EmptyState, Pill, SectionTitle, Spinner } from "@/components/ui";
import { formatPaise, shortId } from "@/lib/format";
import type { RankingEntry } from "@/lib/types";

export default function LeaderboardPage() {
  const { api, users, summaries, activeUserId, activeUser } = useLedger();

  const [entries, setEntries] = useState<RankingEntry[]>([]);
  const [pageSize, setPageSize] = useState(20);
  const [cursor, setCursor] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (size: number, cursorValue: string) => {
      setLoading(true);
      setError(null);
      const result = await api("GET", "/ranking", {
        query: { page_size: size, cursor: cursorValue },
      });
      setLoading(false);
      if (result.ok && result.data?.success) {
        setEntries(result.data.data.entries ?? []);
        setNextCursor(result.data.data.next_cursor ?? null);
        setCursor(cursorValue);
      } else {
        setEntries([]);
        setNextCursor(null);
        setError(result.data?.error?.message ?? "Unable to load the leaderboard.");
      }
    },
    [api],
  );

  useEffect(() => {
    void load(pageSize, "");
  }, [load, pageSize]);

  const leader = entries[0];
  const topScore = leader?.score ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-100">Leaderboard</h1>
          <p className="mt-1 text-sm text-slate-400">
            Accounts ranked by a blend of settled volume and transaction frequency.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Rows per page"
            value={pageSize}
            onChange={(event) => setPageSize(Number(event.target.value))}
            className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-200"
          >
            <option value={5}>5 rows</option>
            <option value={10}>10 rows</option>
            <option value={20}>20 rows</option>
            <option value={50}>50 rows</option>
          </select>
          <button
            onClick={() => void load(pageSize, "")}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-50"
          >
            {loading ? <Spinner className="text-white" /> : null}
            Refresh
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-800/60 bg-rose-950/40 px-4 py-3 text-xs text-rose-300">
          {error}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <SectionTitle
            title="Global ranking"
            hint={new Date().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
            icon={
              <svg className="h-4 w-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4M7.8 4.7A3.4 3.4 0 009.8 3.9a3.4 3.4 0 014.4 0 3.4 3.4 0 001.9.8 3.4 3.4 0 013.2 3.2 3.4 3.4 0 00.8 1.9 3.4 3.4 0 010 4.4 3.4 3.4 0 00-.8 1.9 3.4 3.4 0 01-3.2 3.2 3.4 3.4 0 00-1.9.8 3.4 3.4 0 01-4.4 0 3.4 3.4 0 00-1.9-.8 3.4 3.4 0 01-3.2-3.2 3.4 3.4 0 00-.8-1.9 3.4 3.4 0 010-4.4 3.4 3.4 0 00.8-1.9 3.4 3.4 0 013.2-3.2z" />
              </svg>
            }
            action={<Pill tone="amber">{entries.length} shown</Pill>}
          />

          <div className="mt-4 overflow-hidden rounded-xl border border-slate-800">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-900 text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="w-14 px-3 py-2.5 text-center">Rank</th>
                  <th className="px-3 py-2.5">Account</th>
                  <th className="px-3 py-2.5 text-right">Balance</th>
                  <th className="px-3 py-2.5 text-right">Score</th>
                  <th className="hidden px-3 py-2.5 text-right sm:table-cell">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 bg-slate-950/40">
                {loading && entries.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center italic text-slate-500">
                      Loading rankings…
                    </td>
                  </tr>
                ) : entries.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center italic text-slate-500">
                      No ranking data yet. Settle a transfer or seed demo data.
                    </td>
                  </tr>
                ) : (
                  entries.map((entry) => {
                    const user = users.find((item) => item.id === entry.user_id);
                    const isActive = entry.user_id === activeUserId;
                    const share = topScore > 0 ? Math.round((entry.score / topScore) * 100) : 0;
                    return (
                      <tr
                        key={entry.user_id}
                        className={isActive ? "bg-blue-950/20" : "hover:bg-slate-900/40"}
                      >
                        <td className="px-3 py-3 text-center">
                          <span
                            className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold ${
                              entry.rank === 1
                                ? "bg-amber-400 text-amber-950"
                                : entry.rank === 2
                                  ? "bg-slate-300 text-slate-900"
                                  : entry.rank === 3
                                    ? "bg-amber-700 text-amber-50"
                                    : "bg-slate-800 text-slate-400"
                            }`}
                          >
                            {entry.rank}
                          </span>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2">
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-slate-200">
                                {user?.name ?? entry.name ?? "Unnamed"}
                              </p>
                              <p className="truncate font-mono text-[9px] text-slate-500">
                                {shortId(entry.user_id.replace(/-/g, ""))}
                              </p>
                            </div>
                            {isActive ? <Pill tone="blue">you</Pill> : null}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-slate-300">
                          {user ? formatPaise(user.balance_subunits) : "—"}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-amber-300">
                          {entry.score.toLocaleString()}
                        </td>
                        <td className="hidden px-3 py-3 sm:table-cell">
                          <div className="ml-auto flex w-24 items-center gap-2">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-amber-600 to-yellow-400"
                                style={{ width: `${Math.max(3, share)}%` }}
                              />
                            </div>
                            <span className="w-7 text-right text-[9px] text-slate-500">{share}%</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex items-center justify-between gap-2">
            <button
              onClick={() => void load(pageSize, "")}
              disabled={loading || cursor === ""}
              className="rounded-lg bg-slate-800 px-3 py-1.5 text-[10px] font-semibold text-slate-200 transition-colors hover:bg-slate-700 disabled:opacity-30"
            >
              Reset to page 1
            </button>
            <div className="flex items-center gap-2">
              <span className="max-w-[220px] truncate font-mono text-[9px] text-slate-600">
                {nextCursor ? "more results" : "end of ranking"}
              </span>
              <button
                onClick={() => nextCursor && void load(pageSize, nextCursor)}
                disabled={!nextCursor || loading}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-[10px] font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-30"
              >
                Next page →
              </button>
            </div>
          </div>
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <SectionTitle
              title="How scoring works"
              icon={
                <svg className="h-4 w-4 text-violet-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              }
            />
            <ul className="mt-4 space-y-2 text-[11px] leading-relaxed text-slate-400">
              <li className="rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-2">
                <span className="font-semibold text-slate-200">Volume component</span> — grows with
                the total value an account settles.
              </li>
              <li className="rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-2">
                <span className="font-semibold text-slate-200">Frequency component</span> — rewards a
                steady stream of transactions.
              </li>
              <li className="rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-2">
                Scores are rebuilt from PostgreSQL and mirrored to Redis for fast reads.
              </li>
            </ul>
          </Card>

          <Card>
            <SectionTitle
              title="Acting account"
              icon={
                <svg className="h-4 w-4 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
              }
            />
            {activeUser ? (
              <div className="mt-4 space-y-2 text-xs text-slate-400">
                <div className="flex justify-between">
                  <span>Name</span>
                  <span className="font-semibold text-slate-200">{activeUser.name}</span>
                </div>
                <div className="flex justify-between">
                  <span>Balance</span>
                  <span className="font-mono text-emerald-300">
                    {formatPaise(activeUser.balance_subunits)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Score</span>
                  <span className="font-mono text-amber-300">
                    {(summaries[activeUser.id]?.ranking_score ?? 0).toLocaleString()}
                  </span>
                </div>
              </div>
            ) : (
              <div className="mt-4">
                <EmptyState
                  title="No acting account"
                  message="Pick an account in the header to highlight its row."
                />
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
