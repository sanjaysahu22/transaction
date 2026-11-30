export interface User {
  id: string;
  name: string;
  email: string;
  balance_subunits: number;
}

export interface RankingEntry {
  rank: number;
  user_id: string;
  name: string;
  score: number;
}

export interface UserSummary {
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

export interface TransactionItem {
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

export interface ApiResult {
  ok: boolean;
  status: number;
  /** Raw decoded JSON (or text) returned by the ledger API. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
}
