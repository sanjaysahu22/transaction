package models

import (
	"testing"
	"time"
)

func TestComputeRankingScore(t *testing.T) {
	now := time.Now().UTC()

	tests := []struct {
		name      string
		debited   int64
		count     int
		last      *time.Time
		wantScore int64
	}{
		{
			name:      "volume and frequency only",
			debited:   10_000,
			count:     2,
			last:      nil,
			wantScore: 6_000 + 2*100*30,
		},
		{
			name:      "recency within seven days",
			debited:   100,
			count:     1,
			last:      ptr(now.Add(-24 * time.Hour)),
			wantScore: 60 + 3_000 + 50_000,
		},
		{
			name:      "recency within thirty days",
			debited:   100,
			count:     1,
			last:      ptr(now.Add(-20 * 24 * time.Hour)),
			wantScore: 60 + 3_000 + 10_000,
		},
		{
			name:      "recency outside thirty days",
			debited:   100,
			count:     1,
			last:      ptr(now.Add(-60 * 24 * time.Hour)),
			wantScore: 60 + 3_000,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := ComputeRankingScore(tt.debited, tt.count, tt.last, now)
			if got != tt.wantScore {
				t.Fatalf("ComputeRankingScore() = %d, want %d", got, tt.wantScore)
			}
		})
	}
}

func ptr(t time.Time) *time.Time { return &t }
