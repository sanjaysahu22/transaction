"use client";

import { useMemo } from "react";
import { useLedger } from "@/components/ledger-provider";
import { Bar, Card, EmptyState, Pill, SectionTitle, Spinner, StatCard } from "@/components/ui";
import { formatPaise, formatRelative, shortId } from "@/lib/format";

export default function AnalyticsPage() {
  const { users, summaries, summariesLoading, activeUserId, loadingUsers, refreshUsers, seedDemo } =
    useLedger();

  const rows = useMemo(
    () =>
      users.map((user) => {
        const summary = summaries[user.id];
        const debited = summary?.total_debited ?? 0;
        const credited = summary?.total_credited ?? 0;
        const count = summary?.transaction_count ?? 0;
        return {
          user,
          summary,
          debited,
          credited,
          count,
          net: credited - debited,
          average: count > 0 ? Math.round(debited / count) : 0,
          score: summary?.ranking_score ?? 0,
        };
      }),
    [users, summaries],
  );

  const totals = useMemo(() => {
    const balance = users.reduce((sum, user) => sum + user.balance_subunits, 0);
    const debited = rows.reduce((sum, row) => sum + row.debited, 0);
    const credited = rows.reduce((sum, row) => sum + row.credited, 0);
    const count = rows.reduce((sum, row) => sum + row.count, 0);
    return {
      balance,
      debited,
      credited,
      count,
      average: count > 0 ? Math.round(debited / count) : 0,
    };
  }, [users, rows]);

  const byBalance = useMemo(
    () => [...rows].sort((a, b) => b.user.balance_subunits - a.user.balance_subunits).slice(0, 8),
    [rows],
  );
  const maxBalance = byBalance[0]?.user.balance_subunits ?? 0;

  const byScore = useMemo(
    () => [...rows].sort((a, b) => b.score - a.score).slice(0, 5),
    [rows],
  );
  const byNet = useMemo(() => [...rows].sort((a, b) => b.net - a.net), [rows]);
  const maxNet = useMemo(
    () => byNet.reduce((max, row) => Math.max(max, Math.abs(row.net)), 0),
    [byNet],
  );

  const flowTotal = totals.debited + totals.credited;
  const debitShare = flowTotal > 0 ? Math.round((totals.debited / flowTotal) * 100) : 50;

  const mostActive = useMemo(
    () => [...rows].sort((a, b) => b.count - a.count)[0],
    [rows],
  );
  const largestBalance = byBalance[0];
  const topScore = byScore[0];
  const netInflow = byNet[0];
  const netOutflow = byNet[byNet.length - 1];

  const handleSeed = async () => {
    const result = await seedDemo();
    if (!result.ok) alert(result.message);
  };

  if (users.length === 0 && !loadingUsers) {
    return (
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-100">Analytics</h1>
          <p className="mt-1 text-sm text-slate-400">
            Aggregated balance, flow and ranking insights across the sandbox.
          </p>
        </div>
        <Card>
          <EmptyState
            title="No data to analyse"
            message="Seed the demo dataset or create accounts and settle a few transfers, then return here."
            action={
              <button
                onClick={handleSeed}
                className="rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                Seed demo data
              </button>
            }
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-100">Analytics</h1>
          <p className="mt-1 text-sm text-slate-400">
            Balance concentration, money flow and ranking composition in one place.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {summariesLoading ? (
            <span className="inline-flex items-center gap-2 text-[11px] text-slate-500">
              <Spinner /> updating
            </span>
          ) : (
            <Pill tone="emerald">live</Pill>
          )}
          <button
            onClick={() => void refreshUsers()}
            disabled={loadingUsers}
            className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-50"
          >
            Refresh
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard
          label="Capital on ledger"
          value={formatPaise(totals.balance)}
          hint={`${users.length} accounts`}
          tone="emerald"
        />
        <StatCard
          label="Debits settled"
          value={formatPaise(totals.debited)}
          hint={`${totals.count} ledger entries`}
          tone="rose"
        />
        <StatCard
          label="Credits settled"
          value={formatPaise(totals.credited)}
          hint="Mirror of debits"
          tone="blue"
        />
        <StatCard
          label="Avg debit size"
          value={formatPaise(totals.average)}
          hint="Debits ÷ entries"
          tone="amber"
        />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <SectionTitle
            title="Balance concentration"
            hint="Top holders and how much of the ledger they control"
            icon={
              <svg className="h-4 w-4 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 3v18M3 11h18" />
              </svg>
            }
          />
          <div className="mt-4 space-y-3">
            {byBalance.map((row) => {
              const share = totals.balance > 0 ? (row.user.balance_subunits / totals.balance) * 100 : 0;
              return (
                <div key={row.user.id}>
                  <div className="mb-1 flex items-center justify-between gap-3 text-xs">
                    <span className={`truncate ${row.user.id === activeUserId ? "font-semibold text-blue-300" : "text-slate-300"}`}>
                      {row.user.name}
                    </span>
                    <span className="shrink-0 font-mono text-slate-400">
                      {formatPaise(row.user.balance_subunits)}
                      <span className="ml-2 text-[10px] text-slate-600">{share.toFixed(1)}%</span>
                    </span>
                  </div>
                  <Bar value={row.user.balance_subunits} max={maxBalance} tone="emerald" />
                </div>
              );
            })}
          </div>
        </Card>

        <Card>
          <SectionTitle
            title="Debit / credit split"
            hint="Every transfer produces one of each, so these should stay balanced"
            icon={
              <svg className="h-4 w-4 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
              </svg>
            }
          />
          <div className="mt-6">
            <div className="flex h-4 w-full overflow-hidden rounded-full bg-slate-800">
              <div className="h-full bg-gradient-to-r from-rose-600 to-rose-400" style={{ width: `${debitShare}%` }} />
              <div className="h-full flex-1 bg-gradient-to-r from-blue-500 to-teal-400" />
            </div>
            <div className="mt-3 flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-2 text-rose-300">
                <span className="h-2 w-2 rounded-full bg-rose-400" />
                Debits {formatPaise(totals.debited)}
              </span>
              <span className="flex items-center gap-2 text-teal-300">
                Credits {formatPaise(totals.credited)}
                <span className="h-2 w-2 rounded-full bg-teal-400" />
              </span>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-3 gap-3 border-t border-slate-800/70 pt-4 text-center">
            <div>
              <p className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Entries</p>
              <p className="mt-1 text-sm font-bold text-slate-200">{totals.count}</p>
            </div>
            <div>
              <p className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Largest balance</p>
              <p className="mt-1 truncate text-sm font-bold text-emerald-300">
                {largestBalance ? largestBalance.user.name.split(" ")[0] : "—"}
              </p>
            </div>
            <div>
              <p className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Most active</p>
              <p className="mt-1 truncate text-sm font-bold text-blue-300">
                {mostActive ? mostActive.user.name.split(" ")[0] : "—"}
              </p>
            </div>
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <SectionTitle
            title="Net flow per account"
            hint="Credits received minus debits sent since the ledger started"
            icon={
              <svg className="h-4 w-4 text-violet-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 17l6-6 4 4 8-8" />
              </svg>
            }
          />
          <div className="mt-4 space-y-3">
            {byNet.map((row) => {
              const pct = maxNet > 0 ? Math.min(100, (Math.abs(row.net) / maxNet) * 100) : 0;
              const positive = row.net >= 0;
              return (
                <div key={row.user.id} className="flex items-center gap-3">
                  <span className="w-28 shrink-0 truncate text-[11px] text-slate-400">{row.user.name}</span>
                  <div className="relative h-2.5 flex-1 rounded-full bg-slate-800/70">
                    <div className="absolute inset-y-0 left-1/2 w-px bg-slate-700" />
                    <div
                      className={`absolute inset-y-0 rounded-full ${
                        positive ? "left-1/2 bg-gradient-to-r from-emerald-600 to-teal-400" : "right-1/2 bg-gradient-to-l from-rose-600 to-pink-400"
                      }`}
                      style={{ width: `${pct / 2}%` }}
                    />
                  </div>
                  <span
                    className={`w-24 shrink-0 text-right font-mono text-[11px] font-semibold ${
                      positive ? "text-emerald-300" : "text-rose-300"
                    }`}
                  >
                    {positive ? "+" : "−"}
                    {formatPaise(Math.abs(row.net))}
                  </span>
                </div>
              );
            })}
            {byNet.length === 0 ? (
              <p className="py-6 text-center text-xs italic text-slate-500">No flow recorded yet.</p>
            ) : null}
          </div>
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <SectionTitle
              title="Ranking composition"
              hint="Score split for the current top accounts"
              icon={
                <svg className="h-4 w-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6m6 0h4m-4 0a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V5z" />
                </svg>
              }
            />
            <div className="mt-4 space-y-3">
              {byScore.map((row) => {
                const volume = row.summary?.score_breakdown?.volume_component ?? row.score;
                const frequency = row.summary?.score_breakdown?.frequency_component ?? 0;
                const total = volume + frequency;
                const volumePct = total > 0 ? (volume / total) * 100 : 50;
                return (
                  <div key={row.user.id}>
                    <div className="mb-1 flex items-center justify-between text-[11px]">
                      <span className="truncate text-slate-300">{row.user.name}</span>
                      <span className="font-mono text-amber-300">{row.score.toLocaleString()}</span>
                    </div>
                    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                      <div className="h-full bg-gradient-to-r from-amber-600 to-yellow-400" style={{ width: `${volumePct}%` }} />
                      <div className="h-full flex-1 bg-gradient-to-r from-violet-600 to-fuchsia-400" />
                    </div>
                  </div>
                );
              })}
              {byScore.length === 0 ? (
                <p className="py-6 text-center text-xs italic text-slate-500">No scores yet.</p>
              ) : null}
            </div>
            <div className="mt-4 flex items-center justify-between text-[10px] text-slate-500">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-amber-400" /> volume
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-fuchsia-400" /> frequency
              </span>
            </div>
          </Card>

          <Card>
            <SectionTitle
              title="Highlights"
              icon={
                <svg className="h-4 w-4 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
              }
            />
            <div className="mt-4 space-y-2 text-[11px]">
              <div className="rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-2">
                <p className="text-slate-500">Top score</p>
                <p className="mt-0.5 font-semibold text-slate-200">
                  {topScore ? `${topScore.user.name} · ${topScore.score.toLocaleString()}` : "—"}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-2">
                <p className="text-slate-500">Largest net inflow</p>
                <p className="mt-0.5 font-semibold text-emerald-300">
                  {netInflow ? `${netInflow.user.name} · +${formatPaise(netInflow.net)}` : "—"}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-2">
                <p className="text-slate-500">Largest net outflow</p>
                <p className="mt-0.5 font-semibold text-rose-300">
                  {netOutflow ? `${netOutflow.user.name} · −${formatPaise(Math.abs(netOutflow.net))}` : "—"}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-2">
                <p className="text-slate-500">Last activity</p>
                <p className="mt-0.5 font-semibold text-slate-200">
                  {mostActive?.summary?.last_transaction_at
                    ? formatRelative(mostActive.summary.last_transaction_at)
                    : "no transfers yet"}
                </p>
              </div>
            </div>
          </Card>
        </div>
      </div>

      <Card>
        <SectionTitle
          title="Account breakdown"
          hint="Per-account balances, activity and efficiency"
          icon={
            <svg className="h-4 w-4 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16" />
            </svg>
          }
        />
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-500">
                <th className="py-2 pr-3">Account</th>
                <th className="px-3 py-2 text-right">Balance</th>
                <th className="px-3 py-2 text-right">Debited</th>
                <th className="px-3 py-2 text-right">Credited</th>
                <th className="px-3 py-2 text-right">Entries</th>
                <th className="px-3 py-2 text-right">Avg debit</th>
                <th className="px-3 py-2 text-right">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {[...rows]
                .sort((a, b) => b.user.balance_subunits - a.user.balance_subunits)
                .map((row) => (
                  <tr key={row.user.id} className={row.user.id === activeUserId ? "bg-blue-950/20" : ""}>
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold text-slate-200">{row.user.name}</p>
                      <p className="font-mono text-[9px] text-slate-500">{shortId(row.user.id)}</p>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-emerald-300">
                      {formatPaise(row.user.balance_subunits)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-rose-300">{formatPaise(row.debited)}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-teal-300">{formatPaise(row.credited)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-300">{row.count}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-300">{formatPaise(row.average)}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-amber-300">{row.score.toLocaleString()}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
