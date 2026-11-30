"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { ApiResult, User, UserSummary } from "@/lib/types";

const STORAGE_KEY = "ledger.activeUserId";

interface RequestOptions {
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  headers?: Record<string, string>;
}

type MutationResult = { ok: boolean; message?: string };

interface LedgerContextValue {
  users: User[];
  activeUserId: string;
  activeUser: User | null;
  setActiveUserId: (id: string) => void;
  loadingUsers: boolean;
  usersError: string | null;
  summaries: Record<string, UserSummary>;
  summariesLoading: boolean;
  refreshUsers: (selectAfter?: string) => Promise<User[]>;
  refreshSummaries: () => Promise<void>;
  createUser: (input: { name: string; email: string }) => Promise<MutationResult>;
  seedDemo: () => Promise<MutationResult>;
  api: (
    method: string,
    path: string,
    options?: RequestOptions,
  ) => Promise<ApiResult>;
}

const LedgerContext = createContext<LedgerContextValue | null>(null);

export function LedgerProvider({ children }: { children: ReactNode }) {
  const [users, setUsers] = useState<User[]>([]);
  const [activeUserId, setActiveUserIdState] = useState("");
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [summaries, setSummaries] = useState<Record<string, UserSummary>>({});
  const [summariesLoading, setSummariesLoading] = useState(false);

  const api = useCallback(
    async (
      method: string,
      path: string,
      options: RequestOptions = {},
    ): Promise<ApiResult> => {
      let url = `/api${path}`;

      if (options.query) {
        const params = new URLSearchParams();
        Object.entries(options.query).forEach(([key, value]) => {
          if (value !== undefined && value !== "") {
            params.set(key, String(value));
          }
        });
        const queryString = params.toString();
        if (queryString) url += `?${queryString}`;
      }

      try {
        const response = await fetch(url, {
          method,
          cache: "no-store",
          headers: {
            "Content-Type": "application/json",
            ...options.headers,
          },
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        });

        const text = await response.text();
        let data: unknown = text;
        try {
          data = JSON.parse(text);
        } catch {
          // Keep the raw text when the response is not JSON.
        }

        return { ok: response.ok, status: response.status, data };
      } catch (error) {
        return {
          ok: false,
          status: 0,
          data: {
            success: false,
            error: {
              message: error instanceof Error ? error.message : "Network error",
            },
          },
        };
      }
    },
    [],
  );

  const refreshUsers = useCallback(
    async (selectAfter?: string): Promise<User[]> => {
      setLoadingUsers(true);
      setUsersError(null);

      const result = await api("GET", "/users");

      setLoadingUsers(false);

      if (!result.ok || !result.data?.success) {
        setUsersError(
          result.data?.error?.message ?? "Unable to load accounts from the API.",
        );
        return [];
      }

      const list: User[] = Array.isArray(result.data.data)
        ? result.data.data
        : [];

      setUsers(list);
      setActiveUserIdState((previous) => {
        if (selectAfter && list.some((user) => user.id === selectAfter)) {
          return selectAfter;
        }
        if (previous && list.some((user) => user.id === previous)) {
          return previous;
        }
        return list[0]?.id ?? "";
      });

      return list;
    },
    [api],
  );

  const refreshSummaries = useCallback(async () => {
    if (users.length === 0) {
      setSummaries({});
      return;
    }

    setSummariesLoading(true);
    const results = await Promise.all(
      users.map(async (user) => {
        const result = await api("GET", `/summary/${user.id}`);
        const summary: UserSummary | null =
          result.ok && result.data?.success ? result.data.data : null;
        return [user.id, summary] as const;
      }),
    );

    const next: Record<string, UserSummary> = {};
    for (const [id, summary] of results) {
      if (summary) next[id] = summary;
    }
    setSummaries(next);
    setSummariesLoading(false);
  }, [api, users]);

  const createUser = useCallback(
    async (input: { name: string; email: string }): Promise<MutationResult> => {
      const result = await api("POST", "/users", { body: input });
      if (result.ok && result.data?.success) {
        await refreshUsers(result.data.data?.id);
        return { ok: true };
      }
      return {
        ok: false,
        message: result.data?.error?.message ?? "Failed to create account.",
      };
    },
    [api, refreshUsers],
  );

  const seedDemo = useCallback(async (): Promise<MutationResult> => {
    const result = await api("POST", "/seed", { body: {} });
    if (result.ok) {
      const seeded: User[] = Array.isArray(result.data?.data?.users)
        ? result.data.data.users
        : [];
      await refreshUsers(seeded[0]?.id);
      return { ok: true };
    }
    return {
      ok: false,
      message: result.data?.error?.message ?? "Failed to seed demo data.",
    };
  }, [api, refreshUsers]);

  // Restore the acting account, then load everything.
  useEffect(() => {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved) setActiveUserIdState(saved);
    void refreshUsers();
  }, [refreshUsers]);

  useEffect(() => {
    if (activeUserId) {
      window.localStorage.setItem(STORAGE_KEY, activeUserId);
    }
  }, [activeUserId]);

  // Keep per-account summaries in sync with the account list.
  useEffect(() => {
    void refreshSummaries();
  }, [refreshSummaries]);

  const setActiveUserId = useCallback((id: string) => {
    setActiveUserIdState(id);
  }, []);

  const activeUser = useMemo(
    () => users.find((user) => user.id === activeUserId) ?? null,
    [users, activeUserId],
  );

  const value = useMemo<LedgerContextValue>(
    () => ({
      users,
      activeUserId,
      activeUser,
      setActiveUserId,
      loadingUsers,
      usersError,
      summaries,
      summariesLoading,
      refreshUsers,
      refreshSummaries,
      createUser,
      seedDemo,
      api,
    }),
    [
      users,
      activeUserId,
      activeUser,
      setActiveUserId,
      loadingUsers,
      usersError,
      summaries,
      summariesLoading,
      refreshUsers,
      refreshSummaries,
      createUser,
      seedDemo,
      api,
    ],
  );

  return (
    <LedgerContext.Provider value={value}>{children}</LedgerContext.Provider>
  );
}

export function useLedger(): LedgerContextValue {
  const context = useContext(LedgerContext);
  if (!context) {
    throw new Error("useLedger must be used inside <LedgerProvider>");
  }
  return context;
}
