package service

import (
	"context"
	"time"

	"ledger/internal/models"
)

// Health probes PostgreSQL and Redis. Redis being unavailable degrades the
// service (rate limiting and ranking fall back to local/DB paths) without
// taking transactions down.
func (s *Service) Health(ctx context.Context) models.HealthResponse {
	report := models.HealthResponse{
		Status: "ok",
		Checks: map[string]string{},
	}

	dbCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if err := s.store.Ping(dbCtx); err != nil {
		report.Checks["database"] = "error: " + err.Error()
		report.Status = "degraded"
	} else {
		report.Checks["database"] = "ok"
	}

	if s.rdb == nil {
		report.Checks["redis"] = "error: not configured"
		report.Status = "degraded"
		return report
	}
	redisCtx, cancelRedis := context.WithTimeout(ctx, 2*time.Second)
	defer cancelRedis()
	if err := s.rdb.Ping(redisCtx).Err(); err != nil {
		report.Checks["redis"] = "error: " + err.Error()
		report.Status = "degraded"
	} else {
		report.Checks["redis"] = "ok"
	}
	return report
}
