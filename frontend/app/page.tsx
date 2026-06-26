"use client";

import { useState, useEffect, useCallback, useMemo } from "react";

interface User {
  id: string;
  name: string;
  email: string;
  balance_subunits: number;
}

interface RankingEntry {
  rank: number;
  user_id: string;
  name: string;
  score: number;
}

interface UserSummary {
  user_id: string;
  balance_subunits: number;
  total_debited: number;
  total_credited: number;
  transaction_count: number;
  last_transaction_at: string | null;
  ranking_score: number;
  score_breakdown?: {
    volume_component?: number;
    frequency_component?: number;
    note?: string;
  };
}

interface TransactionHistoryItem {
  id: string;
  amount_subunits: number;
  currency: string;
  transaction_type: "debit" | "credit";
  status: string;
  receiver_id: string;
  created_at: string;
  metadata?: {
    note?: string;
  };
}

interface APILog {
  method: string;
  url: string;
  status: number;
  timeMs: number;
  body: any;
}

function formatPaise(paise: number, currency: string = "INR"): string {
  const formatted = (paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const symbols: Record<string, string> = {
    INR: "₹",
    USD: "$",
    EUR: "€",
    GBP: "£",
    AED: "AED ",
  };
  return (symbols[currency] || `${currency} `) + formatted;
}

function Dashboard() {
  // --- STATE ---
  // Health
  const [dbHealth, setDbHealth] = useState<{ status: string; ok: boolean }>({ status: "pending", ok: false });
  const [redisHealth, setRedisHealth] = useState<{ status: string; ok: boolean }>({ status: "pending", ok: false });
  
  // Users
  const [users, setUsers] = useState<User[]>([]);
  const [activeUserId, setActiveUserId] = useState<string>("");
  const [newUser, setNewUser] = useState({ name: "", email: "" });
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);
  const [seedingDemo, setSeedingDemo] = useState(false);

  // Send Transaction
  const [txForm, setTxForm] = useState({
    receiverId: "",
    amountSubunits: 5000,
    currency: "INR",
    transactionType: "debit" as "debit" | "credit",
    note: "",
  });
  const [sendingTx, setSendingTx] = useState(false);

  // Active User Details & History
  const [activeUserSummary, setActiveUserSummary] = useState<UserSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [txHistory, setTxHistory] = useState<TransactionHistoryItem[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(20);
  const [historyHasNext, setHistoryHasNext] = useState(false);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Leaderboard (Ranking)
  const [ranking, setRanking] = useState<RankingEntry[]>([]);
  const [rankingSize, setRankingSize] = useState(20);
  const [rankCursor, setRankCursor] = useState("");
  const [nextRankCursor, setNextRankCursor] = useState<string | null>(null);
  const [loadingRanking, setLoadingRanking] = useState(false);

  // API logs
  const [logs, setLogs] = useState<APILog | null>(null);
  const [isConsoleOpen, setIsConsoleOpen] = useState(true);

  // Active user details helper
  const activeUser = useMemo(() => {
    return users.find((u) => u.id === activeUserId) || null;
  }, [users, activeUserId]);

  // --- API HELPER ---
  const callApi = useCallback(async (
    method: string,
    path: string,
    options: { body?: any; query?: Record<string, string | number>; headers?: Record<string, string> } = {}
  ) => {
    let url = path;
    if (options.query) {
      const params = new URLSearchParams();
      Object.entries(options.query).forEach(([k, v]) => {
        if (v !== "" && v !== null && v !== undefined) params.set(k, String(v));
      });
      const queryString = params.toString();
      if (queryString) url += `?${queryString}`;
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...options.headers,
    };

    if (activeUserId) {
      headers["X-User-ID"] = activeUserId;
    }

    const start = performance.now();
    try {
      const response = await fetch(url, {
        method,
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
      const duration = Math.round(performance.now() - start);

      let data;
      const text = await response.text();
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }

      setLogs({
        method,
        url,
        status: response.status,
        timeMs: duration,
        body: data,
      });

      return { ok: response.ok, status: response.status, data };
    } catch (error: any) {
      const duration = Math.round(performance.now() - start);
      setLogs({
        method,
        url,
        status: 500,
        timeMs: duration,
        body: { error: error.message || "Network Error" },
      });
      return { ok: false, status: 500, data: null };
    }
  }, [activeUserId]);

  // --- ACTIONS ---

  // Check health
  const checkHealth = useCallback(async () => {
    const { data } = await callApi("GET", "/api/health");
    const checks = data?.data?.checks || {};
    setDbHealth({
      status: checks.database || "error",
      ok: checks.database === "ok",
    });
    setRedisHealth({
      status: checks.redis || "error",
      ok: checks.redis === "ok",
    });
  }, [callApi]);

  // Fetch all users
  const loadUsers = useCallback(async (selectIdAfterLoad?: string) => {
    setLoadingUsers(true);
    const { ok, data } = await callApi("GET", "/api/users");
    setLoadingUsers(false);
    if (ok && data?.success) {
      const loadedUsers = data.data || [];
      setUsers(loadedUsers);

      // Handle selecting a user
      if (selectIdAfterLoad) {
        setActiveUserId(selectIdAfterLoad);
      } else if (loadedUsers.length > 0 && !activeUserId) {
        setActiveUserId(loadedUsers[0].id);
      }
    }
  }, [callApi, activeUserId]);

  // Create new user
  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUser.name || !newUser.email) return;
    setCreatingUser(true);
    const { ok, data } = await callApi("POST", "/api/users", { body: newUser });
    setCreatingUser(false);
    if (ok && data?.success && data.data?.id) {
      const createdId = data.data.id;
      setNewUser({ name: "", email: "" });
      await loadUsers(createdId);
    } else {
      alert(data?.error?.message || "Failed to create user");
    }
  };

  // Seed demo data
  const seedDemo = async () => {
    setSeedingDemo(true);
    const { ok, data } = await callApi("POST", "/api/seed", { body: {} });
    setSeedingDemo(false);
    if (ok) {
      const seededUsers = data?.data?.users || [];
      if (seededUsers.length > 0) {
        await loadUsers(seededUsers[0].id);
      } else {
        await loadUsers();
      }
    }
  };

  // Fetch summary of active user
  const fetchSummary = useCallback(async () => {
    if (!activeUserId) return;
    setLoadingSummary(true);
    const { ok, data } = await callApi("GET", `/api/summary/${activeUserId}`);
    setLoadingSummary(false);
    if (ok && data?.success) {
      setActiveUserSummary(data.data);
    } else {
      setActiveUserSummary(null);
    }
  }, [activeUserId, callApi]);

  // Fetch history of active user
  const fetchHistory = useCallback(async (page: number = historyPage, size: number = historyPageSize) => {
    if (!activeUserId) return;
    setLoadingHistory(true);
    const { ok, data } = await callApi("GET", `/api/transactions/${activeUserId}`, {
      query: { page, page_size: size },
    });
    setLoadingHistory(false);
    if (ok && data?.success) {
      setTxHistory(data.data.transactions || []);
      setHistoryHasNext(data.data.has_next || false);
      setHistoryTotal(data.data.total || 0);
    } else {
      setTxHistory([]);
      setHistoryHasNext(false);
      setHistoryTotal(0);
    }
  }, [activeUserId, historyPage, historyPageSize, callApi]);

  // Send transaction
  const sendTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUserId) return alert("Select an active sender user first.");
    if (!txForm.receiverId) return alert("Select a receiver user.");
    if (txForm.receiverId === activeUserId) return alert("Sender and receiver must differ.");
    if (txForm.amountSubunits <= 0) return alert("Amount must be greater than 0 paise.");

    setSendingTx(true);
    const idempotencyKey = crypto.randomUUID();
    const { ok, data } = await callApi("POST", "/api/transaction", {
      headers: {
        "Idempotency-Key": idempotencyKey,
      },
      body: {
        receiver_id: txForm.receiverId,
        amount_subunits: txForm.amountSubunits,
        currency: txForm.currency,
        transaction_type: txForm.transactionType,
        note: txForm.note.trim() || undefined,
      },
    });
    setSendingTx(false);

    if (ok || data?.idempotent_replay) {
      // Clear form note & reset default amount
      setTxForm((prev) => ({ ...prev, note: "" }));
      // Refresh user balances, history, and summary
      await loadUsers(activeUserId);
      await fetchSummary();
      await fetchHistory(1);
    } else {
      alert(data?.error?.message || "Transaction failed");
    }
  };

  // Fetch rankings
  const fetchRanking = useCallback(async (cursorVal: string = rankCursor, size: number = rankingSize) => {
    if (!activeUserId) return;
    setLoadingRanking(true);
    const { ok, data } = await callApi("GET", "/api/ranking", {
      query: {
        page_size: size,
        cursor: cursorVal,
      },
    });
    setLoadingRanking(false);
    if (ok && data?.success) {
      setRanking(data.data.entries || []);
      setNextRankCursor(data.data.next_cursor || null);
    } else {
      setRanking([]);
      setNextRankCursor(null);
    }
  }, [activeUserId, rankCursor, rankingSize, callApi]);

  // --- EFFECTS ---
  // Init
  useEffect(() => {
    checkHealth();
    loadUsers();
  }, [checkHealth, loadUsers]);

  // When active user changes, load their detail files
  useEffect(() => {
    if (activeUserId) {
      fetchSummary();
      fetchHistory(1);
      // Auto-set the first receiver in the form (excluding active user)
      const firstAvailableReceiver = users.find((u) => u.id !== activeUserId);
      setTxForm((prev) => ({
        ...prev,
        receiverId: firstAvailableReceiver ? firstAvailableReceiver.id : "",
      }));
    } else {
      setActiveUserSummary(null);
      setTxHistory([]);
    }
  }, [activeUserId, fetchSummary, fetchHistory, users]);

  // Auto load rankings when active user changes or size changes
  useEffect(() => {
    if (activeUserId) {
      fetchRanking(rankCursor, rankingSize);
    }
  }, [activeUserId, rankCursor, rankingSize, fetchRanking]);

  // Update receiver select options when active user or users list changes
  const receiverOptions = useMemo(() => {
    return users.filter((u) => u.id !== activeUserId);
  }, [users, activeUserId]);

  return (
    <div className="flex flex-col min-h-screen bg-slate-950 text-slate-100 font-sans antialiased pb-48">
      {/* Top Header */}
      <header className="sticky top-0 z-40 bg-slate-900/80 backdrop-blur-md border-b border-slate-800 px-6 py-4 flex flex-wrap items-center justify-between gap-4 shadow-md">
        <div className="flex items-center gap-3">
          <div className="bg-gradient-to-tr from-blue-600 to-indigo-500 p-2 rounded-lg shadow-inner">
            <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
            </svg>
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight bg-gradient-to-r from-blue-400 to-indigo-200 bg-clip-text text-transparent">
              Ledger Premium Dashboard
            </h1>
            <p className="text-xs text-slate-400">Next.js + Django Distributed Ledger Sandbox</p>
          </div>
        </div>

        {/* Health Indicators */}
        <div className="flex items-center gap-3 bg-slate-950/80 py-1.5 px-3 rounded-full border border-slate-800">
          <div className="flex items-center gap-2">
            <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Database:</span>
            <span
              className={`inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full font-medium border ${
                dbHealth.ok
                  ? "bg-emerald-950/50 border-emerald-800 text-emerald-400"
                  : "bg-rose-950/50 border-rose-800 text-rose-400"
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${dbHealth.ok ? "bg-emerald-400" : "bg-rose-400 animate-pulse"}`}></span>
              {dbHealth.status}
            </span>
          </div>
          <div className="w-[1px] h-4 bg-slate-800"></div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Redis Cache:</span>
            <span
              className={`inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full font-medium border ${
                redisHealth.ok
                  ? "bg-emerald-950/50 border-emerald-800 text-emerald-400"
                  : "bg-rose-950/50 border-rose-800 text-rose-400"
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${redisHealth.ok ? "bg-emerald-400" : "bg-rose-400 animate-pulse"}`}></span>
              {redisHealth.status}
            </span>
          </div>
          <button
            onClick={checkHealth}
            title="Refresh Health Status"
            className="p-1 rounded-full text-slate-400 hover:bg-slate-800 hover:text-white transition-all cursor-pointer"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 1121.21 8H18.2" />
            </svg>
          </button>
        </div>
      </header>

      {/* Main Grid */}
      <div className="max-w-[1600px] w-full mx-auto p-6 grid grid-cols-1 lg:grid-cols-4 gap-6">
        
        {/* Column 1: User Control Center */}
        <div className="flex flex-col gap-6 lg:col-span-1">
          {/* Active User Selection */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-xl backdrop-blur-sm flex flex-col gap-4">
            <h2 className="text-sm font-semibold tracking-wide text-slate-300 uppercase flex items-center gap-2">
              <svg className="w-4 h-4 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
              </svg>
              Active User Context
            </h2>

            <div className="flex flex-col gap-2">
              <label className="text-xs text-slate-400 font-medium">Select Sender Identity (`X-User-ID`)</label>
              <select
                value={activeUserId}
                onChange={(e) => setActiveUserId(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 rounded-xl px-3 py-2 text-sm text-slate-100 transition-all outline-none"
              >
                <option value="">-- No User Selected --</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} (Balance: {formatPaise(u.balance_subunits)})
                  </option>
                ))}
              </select>
            </div>

            {/* Quick Demo seed */}
            <div className="flex gap-2">
              <button
                onClick={() => loadUsers(activeUserId)}
                disabled={loadingUsers}
                className="flex-1 text-center bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 font-medium py-2 px-3 rounded-xl text-xs transition-colors cursor-pointer"
              >
                {loadingUsers ? "Loading..." : "Refresh Users"}
              </button>
              <button
                onClick={seedDemo}
                disabled={seedingDemo}
                className="flex-1 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-medium py-2 px-3 rounded-xl text-xs transition-colors cursor-pointer shadow-md shadow-indigo-950/50"
              >
                {seedingDemo ? "Seeding..." : "Seed Demo Data"}
              </button>
            </div>

            {/* Users list for rapid toggle */}
            <div className="border-t border-slate-800 pt-3">
              <span className="text-xs text-slate-400 font-medium block mb-2">Users in Sandbox</span>
              <div className="max-h-48 overflow-y-auto space-y-1 pr-1 custom-scrollbar">
                {users.length === 0 ? (
                  <p className="text-xs text-slate-500 italic py-2">No users. Create or seed to start.</p>
                ) : (
                  users.map((u) => (
                    <button
                      key={u.id}
                      onClick={() => setActiveUserId(u.id)}
                      className={`w-full text-left p-2 rounded-lg text-xs transition-all flex justify-between items-center ${
                        activeUserId === u.id
                          ? "bg-blue-600/25 border border-blue-500/50 text-blue-200"
                          : "bg-slate-950/40 border border-slate-800 hover:bg-slate-800/40 text-slate-400"
                      }`}
                    >
                      <div className="truncate pr-2">
                        <p className="font-bold truncate">{u.name}</p>
                        <p className="font-mono text-[9px] opacity-75">{u.id.substring(0, 8)}...</p>
                      </div>
                      <span className="font-semibold text-slate-200">{formatPaise(u.balance_subunits)}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Create User Card */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-xl backdrop-blur-sm">
            <h2 className="text-sm font-semibold tracking-wide text-slate-300 uppercase flex items-center gap-2 mb-4">
              <svg className="w-4 h-4 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
              </svg>
              Create Account
            </h2>
            <form onSubmit={createUser} className="space-y-3">
              <div>
                <label className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Satoshi Nakamoto"
                  value={newUser.name}
                  onChange={(e) => setNewUser((prev) => ({ ...prev, name: e.target.value }))}
                  className="w-full bg-slate-950 border border-slate-800 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none transition-all"
                />
              </div>
              <div>
                <label className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block mb-1">Email Address</label>
                <input
                  type="email"
                  required
                  placeholder="satoshi@bitcoin.org"
                  value={newUser.email}
                  onChange={(e) => setNewUser((prev) => ({ ...prev, email: e.target.value }))}
                  className="w-full bg-slate-950 border border-slate-800 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none transition-all"
                />
              </div>
              <button
                type="submit"
                disabled={creatingUser}
                className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-medium py-2 px-3 rounded-xl text-xs transition-colors cursor-pointer shadow-md shadow-emerald-950/50"
              >
                {creatingUser ? "Creating..." : "Create User"}
              </button>
            </form>
          </div>
        </div>

        {/* Column 2: Leaderboard */}
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-xl backdrop-blur-sm lg:col-span-1 flex flex-col gap-4">
          <div className="flex justify-between items-center">
            <h2 className="text-sm font-semibold tracking-wide text-slate-300 uppercase flex items-center gap-2">
              <svg className="w-4 h-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 001.946-.806 3.42 3.42 0 014.438 0 3.42 3.42 0 001.946.806 3.42 3.42 0 013.138 3.138 3.42 3.42 0 00.806 1.946 3.42 3.42 0 010 4.438 3.42 3.42 0 00-.806 1.946 3.42 3.42 0 01-3.138 3.138 3.42 3.42 0 00-1.946.806 3.42 3.42 0 01-4.438 0 3.42 3.42 0 00-1.946-.806 3.42 3.42 0 01-3.138-3.138 3.42 3.42 0 00-.806-1.946 3.42 3.42 0 010-4.438 3.42 3.42 0 00.806-1.946 3.42 3.42 0 013.138-3.138z" />
              </svg>
              Global Leaderboard
            </h2>
            <button
              onClick={() => fetchRanking("", rankingSize)}
              disabled={loadingRanking || !activeUserId}
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white disabled:opacity-30 cursor-pointer"
              title="Refresh Leaderboard"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 1121.21 8H18.2" />
              </svg>
            </button>
          </div>

          <div className="flex gap-2">
            <div className="flex-1">
              <label className="text-[9px] text-slate-500 font-bold uppercase tracking-wider">Page Size</label>
              <select
                value={rankingSize}
                onChange={(e) => setRankingSize(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg py-1 px-2 text-xs outline-none"
              >
                <option value="5">5 rows</option>
                <option value="10">10 rows</option>
                <option value="20">20 rows</option>
                <option value="50">50 rows</option>
              </select>
            </div>
            <div className="flex-[2] flex flex-col justify-end">
              <button
                onClick={() => {
                  setRankCursor("");
                  fetchRanking("", rankingSize);
                }}
                disabled={loadingRanking || !activeUserId}
                className="bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold py-1.5 px-3 rounded-lg border border-slate-750 cursor-pointer transition-colors"
              >
                Reset Page 1
              </button>
            </div>
          </div>

          {/* Rankings Table */}
          <div className="flex-1 min-h-[300px] bg-slate-950 border border-slate-800 rounded-xl overflow-hidden flex flex-col justify-between">
            <div className="overflow-y-auto max-h-[400px]">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="bg-slate-900 border-b border-slate-800 text-slate-400 font-semibold">
                    <th className="py-2.5 px-3 text-center w-12">Rank</th>
                    <th className="py-2.5 px-2">User</th>
                    <th className="py-2.5 px-3 text-right">Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {loadingRanking && ranking.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-8 text-center text-slate-500 italic">
                        Loading rankings...
                      </td>
                    </tr>
                  ) : !activeUserId ? (
                    <tr>
                      <td colSpan={3} className="py-8 text-center text-slate-500 italic">
                        Select a user first
                      </td>
                    </tr>
                  ) : ranking.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-8 text-center text-slate-500 italic">
                        No ranking data
                      </td>
                    </tr>
                  ) : (
                    ranking.map((entry) => (
                      <tr
                        key={entry.user_id}
                        className={`hover:bg-slate-900/40 transition-colors ${
                          entry.user_id === activeUserId ? "bg-blue-900/10 font-bold" : ""
                        }`}
                      >
                        <td className="py-2.5 px-3 text-center">
                          <span
                            className={`inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-bold ${
                              entry.rank === 1
                                ? "bg-amber-400 text-amber-950"
                                : entry.rank === 2
                                ? "bg-slate-300 text-slate-900"
                                : entry.rank === 3
                                ? "bg-amber-600 text-amber-50"
                                : "bg-slate-800 text-slate-400"
                            }`}
                          >
                            {entry.rank}
                          </span>
                        </td>
                        <td className="py-2.5 px-2">
                          <div className="truncate max-w-[120px]" title={entry.name || "Unnamed user"}>
                            {entry.name || "—"}
                          </div>
                          <div className="text-[9px] text-slate-500 font-mono truncate max-w-[120px]">
                            {entry.user_id}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-300">
                          {entry.score.toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Cursor pagination info */}
            {nextRankCursor && (
              <div className="p-3 bg-slate-900 border-t border-slate-800 flex justify-between items-center">
                <span className="text-[9px] text-slate-500 font-mono truncate max-w-[120px]">
                  Next: {nextRankCursor}
                </span>
                <button
                  onClick={() => {
                    setRankCursor(nextRankCursor);
                    fetchRanking(nextRankCursor, rankingSize);
                  }}
                  disabled={loadingRanking}
                  className="bg-blue-600 hover:bg-blue-500 text-white font-semibold py-1 px-2.5 rounded text-[10px] cursor-pointer transition-colors"
                >
                  Next Page &rarr;
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Column 3: Transaction execution */}
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-xl backdrop-blur-sm lg:col-span-1 flex flex-col gap-4">
          <h2 className="text-sm font-semibold tracking-wide text-slate-300 uppercase flex items-center gap-2">
            <svg className="w-4 h-4 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
            </svg>
            Send Transaction
          </h2>

          <form onSubmit={sendTransaction} className="flex flex-col gap-4 flex-1 justify-between">
            <div className="space-y-3.5">
              <div>
                <label className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block mb-1">Receiver Account</label>
                <select
                  value={txForm.receiverId}
                  onChange={(e) => setTxForm((prev) => ({ ...prev, receiverId: e.target.value }))}
                  required
                  className="w-full bg-slate-950 border border-slate-800 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none transition-all"
                >
                  <option value="">-- Select Receiver --</option>
                  {receiverOptions.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.id.substring(0, 8)}...)
                    </option>
                  ))}
                </select>
                {users.length > 0 && receiverOptions.length === 0 && (
                  <p className="text-[10px] text-amber-400/80 mt-1">Add another user to select a receiver.</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block mb-1">Currency</label>
                  <select
                    value={txForm.currency}
                    onChange={(e) => setTxForm((prev) => ({ ...prev, currency: e.target.value }))}
                    className="w-full bg-slate-950 border border-slate-800 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none"
                  >
                    <option>INR</option>
                    <option>USD</option>
                    <option>EUR</option>
                    <option>GBP</option>
                    <option>AED</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block mb-1">Type</label>
                  <select
                    value={txForm.transactionType}
                    onChange={(e) => setTxForm((prev) => ({ ...prev, transactionType: e.target.value as "debit" | "credit" }))}
                    className="w-full bg-slate-950 border border-slate-800 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none"
                  >
                    <option value="debit">Debit</option>
                    <option value="credit">Credit</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block mb-1">
                  Amount in Subunits (Paise)
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  value={txForm.amountSubunits}
                  onChange={(e) => setTxForm((prev) => ({ ...prev, amountSubunits: Number(e.target.value) }))}
                  className="w-full bg-slate-950 border border-slate-800 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none font-mono"
                />
                <div className="flex justify-between items-center mt-1">
                  <span className="text-[10px] text-slate-400 italic">
                    Calculated amount: {formatPaise(txForm.amountSubunits, txForm.currency)}
                  </span>
                  <span className="text-[9px] text-slate-500">100 paise = ₹1.00</span>
                </div>
              </div>

              <div>
                <label className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block mb-1">
                  Optional Note
                </label>
                <textarea
                  placeholder="Brief note (max 256 chars)"
                  value={txForm.note}
                  onChange={(e) => setTxForm((prev) => ({ ...prev, note: e.target.value }))}
                  maxLength={256}
                  className="w-full bg-slate-950 border border-slate-800 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none min-h-[80px] resize-none"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-800/80">
              <button
                type="submit"
                disabled={sendingTx || !activeUserId || !txForm.receiverId}
                className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-semibold py-2.5 px-4 rounded-xl text-xs transition-colors cursor-pointer shadow-lg shadow-blue-950/50 flex items-center justify-center gap-2"
              >
                {sendingTx ? (
                  <>
                    <svg className="animate-spin h-3 w-3 text-white" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                    </svg>
                    Executing...
                  </>
                ) : (
                  "Execute Atomic Ledger Transfer"
                )}
              </button>
              {!activeUserId && (
                <p className="text-[9px] text-rose-400 mt-1 text-center font-medium">Select an active sender user to transact.</p>
              )}
            </div>
          </form>
        </div>

        {/* Column 4: Summary & Transaction History */}
        <div className="lg:col-span-1 flex flex-col gap-6">
          {/* Active User Summary details */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-xl backdrop-blur-sm flex flex-col gap-3">
            <h2 className="text-sm font-semibold tracking-wide text-slate-300 uppercase flex items-center gap-2">
              <svg className="w-4 h-4 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
              </svg>
              Financial Summary
            </h2>

            {loadingSummary ? (
              <p className="text-xs text-slate-500 italic py-4 text-center">Loading snapshot...</p>
            ) : !activeUserSummary ? (
              <p className="text-xs text-slate-500 italic py-4 text-center">No snapshot. Execute a transaction to generate.</p>
            ) : (
              <div className="space-y-3">
                <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 flex justify-between items-center shadow-inner">
                  <div>
                    <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Net Balance</p>
                    <p className="text-lg font-bold text-emerald-400">
                      {formatPaise(activeUserSummary.balance_subunits)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] text-slate-500 font-bold">TXs</p>
                    <p className="text-sm font-bold text-slate-200">{activeUserSummary.transaction_count}</p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-slate-950/40 p-2.5 rounded-lg border border-slate-900">
                    <p className="text-[9px] text-slate-500 uppercase font-bold">Total Debits</p>
                    <p className="text-xs font-semibold text-rose-400">
                      {formatPaise(activeUserSummary.total_debited)}
                    </p>
                  </div>
                  <div className="bg-slate-950/40 p-2.5 rounded-lg border border-slate-900">
                    <p className="text-[9px] text-slate-500 uppercase font-bold">Total Credits</p>
                    <p className="text-xs font-semibold text-emerald-400">
                      {formatPaise(activeUserSummary.total_credited)}
                    </p>
                  </div>
                </div>

                <div className="bg-slate-950/30 p-2.5 rounded-lg border border-slate-900 text-[10px] text-slate-400 space-y-1.5">
                  <div className="flex justify-between">
                    <span>Ranking Score:</span>
                    <span className="font-mono font-semibold text-amber-400">
                      {activeUserSummary.ranking_score.toLocaleString()}
                    </span>
                  </div>
                  {activeUserSummary.score_breakdown && (
                    <div className="border-t border-slate-800/60 pt-1.5 space-y-1 text-[9px] text-slate-500 leading-tight">
                      <p className="font-mono">
                        Debits Component: {activeUserSummary.score_breakdown.volume_component?.toLocaleString()}
                      </p>
                      <p className="font-mono">
                        Frequency Component: {activeUserSummary.score_breakdown.frequency_component?.toLocaleString()}
                      </p>
                      <p className="italic text-[8px] opacity-75">{activeUserSummary.score_breakdown.note}</p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Transaction History list */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-xl backdrop-blur-sm flex-1 flex flex-col gap-3 min-h-[300px]">
            <div className="flex justify-between items-center">
              <h2 className="text-sm font-semibold tracking-wide text-slate-300 uppercase flex items-center gap-2">
                <svg className="w-4 h-4 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                Transaction Ledger
              </h2>
              <span className="text-[10px] bg-slate-950 px-2 py-0.5 rounded border border-slate-800 font-mono text-slate-400">
                Total: {historyTotal}
              </span>
            </div>

            <div className="flex-1 bg-slate-950 border border-slate-800 rounded-xl overflow-hidden flex flex-col justify-between">
              <div className="overflow-y-auto max-h-[360px] divide-y divide-slate-800">
                {loadingHistory && txHistory.length === 0 ? (
                  <p className="text-xs text-slate-500 italic py-10 text-center">Loading ledger history...</p>
                ) : !activeUserId ? (
                  <p className="text-xs text-slate-500 italic py-10 text-center">Select active user to inspect ledger</p>
                ) : txHistory.length === 0 ? (
                  <p className="text-xs text-slate-500 italic py-10 text-center">No ledger records found.</p>
                ) : (
                  txHistory.map((tx) => (
                    <div key={tx.id} className="p-3 text-xs flex justify-between gap-3 hover:bg-slate-900/35 transition-colors">
                      <div className="space-y-1 truncate">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-block w-1.5 h-1.5 rounded-full ${
                              tx.transaction_type === "credit" ? "bg-emerald-400" : "bg-rose-400"
                            }`}
                          ></span>
                          <span className="font-bold capitalize text-slate-200">
                            {tx.transaction_type}
                          </span>
                          <span className="text-[10px] text-slate-500 font-mono">
                            {tx.receiver_id.substring(0, 8)}...
                          </span>
                        </div>
                        {tx.metadata?.note && (
                          <p className="text-[10px] text-slate-400 truncate max-w-[160px]" title={tx.metadata.note}>
                            "{tx.metadata.note}"
                          </p>
                        )}
                        <p className="text-[9px] text-slate-500">
                          {new Date(tx.created_at).toLocaleString("en-IN", {
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </p>
                      </div>
                      <div className="text-right flex flex-col justify-between">
                        <span
                          className={`font-mono font-bold ${
                            tx.transaction_type === "credit" ? "text-emerald-400" : "text-rose-400"
                          }`}
                        >
                          {tx.transaction_type === "credit" ? "+" : "-"}
                          {formatPaise(tx.amount_subunits, tx.currency)}
                        </span>
                        <span className="text-[8px] bg-slate-900 px-1 py-0.5 rounded text-slate-500 font-mono uppercase tracking-wider inline-block ml-auto border border-slate-800">
                          {tx.status}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* History Pagination Footer */}
              {activeUserId && (txHistory.length > 0 || historyPage > 1) && (
                <div className="p-2.5 bg-slate-900 border-t border-slate-800 flex justify-between items-center gap-2">
                  <button
                    onClick={() => {
                      const prevPage = Math.max(1, historyPage - 1);
                      setHistoryPage(prevPage);
                      fetchHistory(prevPage, historyPageSize);
                    }}
                    disabled={historyPage === 1 || loadingHistory}
                    className="bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-200 font-semibold py-1 px-2 rounded text-[10px] transition-colors cursor-pointer"
                  >
                    &larr; Prev
                  </button>
                  <span className="text-[10px] text-slate-400 font-semibold">
                    Page {historyPage}
                  </span>
                  <button
                    onClick={() => {
                      if (historyHasNext) {
                        const nextPage = historyPage + 1;
                        setHistoryPage(nextPage);
                        fetchHistory(nextPage, historyPageSize);
                      }
                    }}
                    disabled={!historyHasNext || loadingHistory}
                    className="bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-200 font-semibold py-1 px-2 rounded text-[10px] transition-colors cursor-pointer"
                  >
                    Next &rarr;
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

      </div>

      {/* Developer API Console Drawer */}
      <footer className="fixed bottom-0 left-0 right-0 z-50 border-t border-slate-800 bg-slate-950/95 backdrop-blur-md shadow-2xl">
        <div
          onClick={() => setIsConsoleOpen((p) => !p)}
          className="bg-slate-900 px-6 py-2.5 flex items-center justify-between cursor-pointer hover:bg-slate-800 transition-colors select-none"
        >
          <div className="flex items-center gap-2">
            <svg className="w-4 h-4 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            <span className="text-xs font-bold tracking-wider text-slate-350 uppercase">
              Last Network Response Log
            </span>
            {logs && (
              <span className={`text-[10px] px-2 py-0.5 rounded font-mono ${
                logs.status >= 200 && logs.status < 300 
                  ? "bg-emerald-950/60 text-emerald-400 border border-emerald-800/40" 
                  : "bg-rose-950/60 text-rose-400 border border-rose-800/40"
              }`}>
                {logs.method} {logs.status} ({logs.timeMs}ms)
              </span>
            )}
          </div>
          <button className="text-slate-400 hover:text-white">
            <svg
              className={`w-4 h-4 transform transition-transform ${isConsoleOpen ? "rotate-180" : ""}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        </div>

        {isConsoleOpen && (
          <div className="px-6 py-4 max-h-56 overflow-y-auto bg-slate-950 font-mono text-xs">
            {logs ? (
              <div className="space-y-2">
                <div className="flex items-center gap-4 text-slate-400 pb-2 border-b border-slate-900">
                  <p>
                    <span className="text-slate-500">Method:</span>{" "}
                    <span className="text-blue-400 font-bold">{logs.method}</span>
                  </p>
                  <p>
                    <span className="text-slate-500">URI:</span>{" "}
                    <span className="text-slate-200">{logs.url}</span>
                  </p>
                  <p>
                    <span className="text-slate-500">Latency:</span>{" "}
                    <span className="text-amber-400 font-bold">{logs.timeMs} ms</span>
                  </p>
                </div>
                <pre className="text-[11px] text-slate-300 overflow-x-auto whitespace-pre-wrap leading-relaxed select-text pr-4">
                  {JSON.stringify(logs.body, null, 2)}
                </pre>
              </div>
            ) : (
              <p className="text-slate-500 italic text-center py-4">
                Execute an action above to inspect live REST response payloads.
              </p>
            )}
          </div>
        )}
      </footer>
    </div>
  );
}

import dynamic from "next/dynamic";
const Home = dynamic(() => Promise.resolve(Dashboard), { ssr: false });
export default Home;
