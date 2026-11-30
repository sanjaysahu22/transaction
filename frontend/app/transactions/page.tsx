"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLedger } from "@/components/ledger-provider";
import { Card, EmptyState, Pill, SectionTitle, Spinner } from "@/components/ui";
import { formatDateTime, formatPaise, shortId } from "@/lib/format";
import type { TransactionItem } from "@/lib/types";

const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED"] as const;

export default function TransactionsPage() {
  const {
    users,
    activeUser,
    activeUserId,
    summaries,
    refreshUsers,
    api,
  } = useLedger();

  const [form, setForm] = useState({
    receiverId: "",
    amountSubunits: 5000,
    currency: "INR",
    transactionType: "debit" as "debit" | "credit",
    note: "",
  });
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const [history, setHistory] = useState<TransactionItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [hasNext, setHasNext] = useState(false);
  const [total, setTotal] = useState(0);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [typeFilter, setTypeFilter] = useState<"all" | "debit" | "credit">("all");

  const summary = activeUserId ? summaries[activeUserId] : undefined;

  const receiverOptions = useMemo(
    () => users.filter((user) => user.id !== activeUserId),
    [users, activeUserId],
  );

  const fetchHistory = useCallback(
    async (nextPage: number, size: number) => {
      if (!activeUserId) return;
      setLoadingHistory(true);
      const result = await api("GET", `/transactions/${activeUserId}`, {
        query: { page: nextPage, page_size: size },
      });
      setLoadingHistory(false);
      if (result.ok && result.data?.success) {
        setHistory(result.data.data.transactions ?? []);
        setHasNext(Boolean(result.data.data.has_next));
        setTotal(result.data.data.total ?? 0);
      } else {
        setHistory([]);
        setHasNext(false);
        setTotal(0);
      }
    },
    [activeUserId, api],
  );

  useEffect(() => {
    setPage(1);
    setHistory([]);
    void fetchHistory(1, pageSize);
  }, [activeUserId, pageSize, fetchHistory]);

  // Default the receiver whenever the acting account changes.
  useEffect(() => {
    if (!activeUserId) return;
    const first = users.find((user) => user.id !== activeUserId);
    setForm((prev) => ({ ...prev, receiverId: first?.id ?? "" }));
  }, [activeUserId, users]);

  const visibleHistory = useMemo(
    () =>
      typeFilter === "all"
        ? history
        : history.filter((tx) => tx.transaction_type === typeFilter),
    [history, typeFilter],
  );

  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeUserId) {
      setNotice({ tone: "error", text: "Select an acting account in the header first." });
      return;
    }
    if (!form.receiverId) {
      setNotice({ tone: "error", text: "Choose a receiver account." });
      return;
    }
    if (form.receiverId === activeUserId) {
      setNotice({ tone: "error", text: "Sender and receiver must be different accounts." });
      return;
    }
    if (!Number.isFinite(form.amountSubunits) || form.amountSubunits <= 0) {
      setNotice({ tone: "error", text: "Amount must be greater than zero." });
      return;
    }

    setSending(true);
    setNotice(null);
    const result = await api("POST", "/transaction", {
      headers: {
        "X-User-ID": activeUserId,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: {
        receiver_id: form.receiverId,
        amount_subunits: form.amountSubunits,
        currency: form.currency,
        transaction_type: form.transactionType,
        note: form.note.trim() || undefined,
      },
    });
    setSending(false);

    if (result.ok || result.data?.idempotent_replay) {
      setForm((prev) => ({ ...prev, note: "" }));
      setNotice({
        tone: "ok",
        text: result.data?.idempotent_replay
          ? "Duplicate request detected — original transfer reused."
          : "Transfer settled atomically.",
      });
      setPage(1);
      await refreshUsers();
      await fetchHistory(1, pageSize);
    } else {
      setNotice({
        tone: "error",
        text: result.data?.error?.message ?? "Transaction failed.",
      });
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-100">Transactions</h1>
        <p className="mt-1 text-sm text-slate-400">
          Execute atomic transfers and inspect the complete ledger for the acting account.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Acting account</p>
          <p className="mt-2 truncate text-sm font-semibold text-slate-100">
            {activeUser ? activeUser.name : "None selected"}
          </p>
          <p className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
            {activeUser ? shortId(activeUser.id) : "—"}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Balance</p>
          <p className="mt-2 text-sm font-bold tabular-nums text-emerald-300">
            {summary ? formatPaise(summary.balance_subunits) : "—"}
          </p>
          <p className="mt-0.5 text-[10px] text-slate-500">{summary?.transaction_count ?? 0} entries</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Debited</p>
          <p className="mt-2 text-sm font-bold tabular-nums text-rose-300">
            {summary ? formatPaise(summary.total_debited) : "—"}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Credited</p>
          <p className="mt-2 text-sm font-bold tabular-nums text-teal-300">
            {summary ? formatPaise(summary.total_credited) : "—"}
          </p>
        </div>
      </div>

      {notice ? (
        <div
          className={`rounded-xl border px-4 py-3 text-xs ${
            notice.tone === "ok"
              ? "border-emerald-800/60 bg-emerald-950/40 text-emerald-300"
              : "border-rose-800/60 bg-rose-950/40 text-rose-300"
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[420px_1fr]">
        <Card className="h-fit">
          <SectionTitle
            title="New transfer"
            hint="Both accounts update in one database transaction"
            icon={
              <svg className="h-4 w-4 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
              </svg>
            }
          />
          <form onSubmit={handleSend} className="mt-4 space-y-4">
            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Receiver account
              </label>
              <select
                required
                value={form.receiverId}
                onChange={(event) => setForm((prev) => ({ ...prev, receiverId: event.target.value }))}
                className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none transition-all focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              >
                <option value="">-- Select receiver --</option>
                {receiverOptions.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.name} ({shortId(user.id)})
                  </option>
                ))}
              </select>
              {users.length > 0 && receiverOptions.length === 0 ? (
                <p className="mt-1 text-[10px] text-amber-400/80">Add a second account to transfer funds.</p>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Currency
                </label>
                <select
                  value={form.currency}
                  onChange={(event) => setForm((prev) => ({ ...prev, currency: event.target.value }))}
                  className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                >
                  {CURRENCIES.map((currency) => (
                    <option key={currency}>{currency}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Direction
                </label>
                <select
                  value={form.transactionType}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      transactionType: event.target.value as "debit" | "credit",
                    }))
                  }
                  className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                >
                  <option value="debit">Debit sender</option>
                  <option value="credit">Credit sender</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Amount in subunits (paise)
              </label>
              <input
                type="number"
                required
                min={1}
                value={form.amountSubunits}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, amountSubunits: Number(event.target.value) }))
                }
                className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
              <div className="mt-1 flex items-center justify-between">
                <span className="text-[10px] italic text-slate-400">
                  {formatPaise(form.amountSubunits, form.currency)}
                </span>
                <div className="flex gap-1">
                  {[1000, 5000, 10000].map((amount) => (
                    <button
                      key={amount}
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, amountSubunits: amount }))}
                      className="rounded-md border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[9px] text-slate-400 hover:bg-slate-800"
                    >
                      {formatPaise(amount, form.currency)}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Note (optional)
              </label>
              <textarea
                maxLength={256}
                value={form.note}
                onChange={(event) => setForm((prev) => ({ ...prev, note: event.target.value }))}
                placeholder="What is this transfer for?"
                className="min-h-[72px] w-full resize-none rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <button
              type="submit"
              disabled={sending || !activeUserId || !form.receiverId}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white shadow-lg shadow-blue-950/50 transition-colors hover:bg-blue-500 disabled:opacity-50"
            >
              {sending ? <Spinner className="text-white" /> : null}
              {sending ? "Executing…" : "Execute atomic transfer"}
            </button>
          </form>
        </Card>

        <Card className="flex min-h-[420px] flex-col">
          <SectionTitle
            title="Ledger entries"
            hint={activeUser ? `History for ${activeUser.name}` : "Select an acting account"}
            icon={
              <svg className="h-4 w-4 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h10M4 18h10" />
              </svg>
            }
            action={
              <div className="flex items-center gap-2">
                <Pill>{total} total</Pill>
                <select
                  aria-label="Filter type"
                  value={typeFilter}
                  onChange={(event) => setTypeFilter(event.target.value as "all" | "debit" | "credit")}
                  className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-[10px] text-slate-300"
                >
                  <option value="all">All</option>
                  <option value="debit">Debits</option>
                  <option value="credit">Credits</option>
                </select>
                <select
                  aria-label="Page size"
                  value={pageSize}
                  onChange={(event) => setPageSize(Number(event.target.value))}
                  className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-[10px] text-slate-300"
                >
                  <option value={10}>10 / page</option>
                  <option value={20}>20 / page</option>
                  <option value={50}>50 / page</option>
                </select>
              </div>
            }
          />

          <div className="mt-4 flex-1 overflow-hidden rounded-xl border border-slate-800 bg-slate-950/50">
            <div className="max-h-[520px] divide-y divide-slate-800/80 overflow-y-auto">
              {loadingHistory ? (
                <p className="py-10 text-center text-xs italic text-slate-500">Loading entries…</p>
              ) : !activeUserId ? (
                <p className="py-10 text-center text-xs italic text-slate-500">
                  Select an acting account to inspect the ledger.
                </p>
              ) : visibleHistory.length === 0 ? (
                <p className="py-10 text-center text-xs italic text-slate-500">
                  No {typeFilter === "all" ? "" : typeFilter} entries on this page.
                </p>
              ) : (
                visibleHistory.map((tx) => (
                  <div key={tx.id} className="flex items-center justify-between gap-3 px-3 py-3 hover:bg-slate-900/40">
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-[10px] font-bold ${
                          tx.transaction_type === "credit"
                            ? "border-emerald-800/60 bg-emerald-950/50 text-emerald-300"
                            : "border-rose-800/60 bg-rose-950/50 text-rose-300"
                        }`}
                      >
                        {tx.transaction_type === "credit" ? "CR" : "DR"}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold capitalize text-slate-200">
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
                    <div className="shrink-0 text-right">
                      <p
                        className={`font-mono text-xs font-bold ${
                          tx.transaction_type === "credit" ? "text-emerald-300" : "text-rose-300"
                        }`}
                      >
                        {tx.transaction_type === "credit" ? "+" : "−"}
                        {formatPaise(tx.amount_subunits, tx.currency)}
                      </p>
                      <p className="text-[9px] uppercase tracking-wider text-slate-500">{tx.status}</p>
                    </div>
                  </div>
                ))
              )}
            </div>

            {activeUserId && total > 0 ? (
              <div className="flex items-center justify-between border-t border-slate-800 bg-slate-900/70 px-3 py-2.5">
                <button
                  onClick={() => {
                    const next = Math.max(1, page - 1);
                    setPage(next);
                    void fetchHistory(next, pageSize);
                  }}
                  disabled={page === 1 || loadingHistory}
                  className="rounded-lg bg-slate-800 px-2.5 py-1 text-[10px] font-semibold text-slate-200 transition-colors hover:bg-slate-700 disabled:opacity-30"
                >
                  ← Prev
                </button>
                <span className="text-[10px] font-semibold text-slate-400">
                  Page {page} · {Math.min(page * pageSize, total)} of {total}
                </span>
                <button
                  onClick={() => {
                    if (!hasNext) return;
                    const next = page + 1;
                    setPage(next);
                    void fetchHistory(next, pageSize);
                  }}
                  disabled={!hasNext || loadingHistory}
                  className="rounded-lg bg-slate-800 px-2.5 py-1 text-[10px] font-semibold text-slate-200 transition-colors hover:bg-slate-700 disabled:opacity-30"
                >
                  Next →
                </button>
              </div>
            ) : null}
          </div>
        </Card>
      </div>

      {users.length === 0 ? (
        <EmptyState
          title="Nothing to transfer yet"
          message="Create accounts first, then come back to send funds between them."
        />
      ) : null}
    </div>
  );
}
