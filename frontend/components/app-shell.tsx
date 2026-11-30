"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { formatPaise } from "@/lib/format";
import { useLedger } from "./ledger-provider";

const NAV_ITEMS = [
  { href: "/", label: "Overview" },
  { href: "/accounts", label: "Accounts" },
  { href: "/transactions", label: "Transactions" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/analytics", label: "Analytics" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { users, activeUserId, setActiveUserId, activeUser } = useLedger();

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-40 border-b border-slate-800 bg-slate-900/85 shadow-lg shadow-black/20 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[1600px] flex-wrap items-center gap-x-8 gap-y-3 px-4 py-3 sm:px-6">
          <Link href="/" className="flex items-center gap-3">
            <span className="rounded-lg bg-gradient-to-tr from-blue-600 to-indigo-500 p-2 shadow-inner">
              <svg
                className="h-5 w-5 text-white"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z"
                />
              </svg>
            </span>
            <span className="text-lg font-bold tracking-tight text-slate-100">
              Ledger{" "}
              <span className="bg-gradient-to-r from-blue-400 to-indigo-300 bg-clip-text text-transparent">
                Premium
              </span>
            </span>
          </Link>

          <nav className="order-3 -mx-1 flex w-full items-center gap-1 overflow-x-auto pb-1 lg:order-none lg:mx-0 lg:w-auto lg:pb-0">
            {NAV_ITEMS.map((item) => {
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? "bg-blue-600/20 text-blue-300 ring-1 ring-blue-500/40"
                      : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-[9px] font-bold uppercase tracking-wider text-slate-500">
                Acting as
              </p>
              <p className="text-xs font-semibold text-slate-200">
                {activeUser ? activeUser.name : "No account"}
              </p>
            </div>
            <select
              aria-label="Acting account"
              value={activeUserId}
              onChange={(event) => setActiveUserId(event.target.value)}
              className="max-w-[220px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none transition-all focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
            >
              <option value="">-- Select account --</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name} · {formatPaise(user.balance_subunits)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 sm:px-6">
        {children}
      </main>

      <footer className="border-t border-slate-800/70 px-6 py-4 text-center text-[11px] text-slate-500">
        Ledger Premium Dashboard — atomic, double-entry ledger sandbox.
      </footer>
    </div>
  );
}
