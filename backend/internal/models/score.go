package models

import "time"

// ComputeRankingScore mirrors the Django implementation exactly:
//
//	volume    = total_debited * 0.6
//	frequency = transaction_count * 100 * 30
//	recency   = 50_000 if active within 7 days, 10_000 within 30 days
func ComputeRankingScore(totalDebited int64, transactionCount int, lastTransactionAt *time.Time, now time.Time) int64 {
	volume := int64(float64(totalDebited) * 0.6)
	frequency := int64(transactionCount) * 100 * 30

	var recency int64
	if lastTransactionAt != nil {
		days := int(now.Sub(*lastTransactionAt).Hours() / 24)
		switch {
		case days <= 7:
			recency = 50_000
		case days <= 30:
			recency = 10_000
		}
	}
	return volume + frequency + recency
}
