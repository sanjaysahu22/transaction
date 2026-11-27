package service

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"

	"ledger/internal/models"
)

const rankingKey = "ranking:global"

// FormatCursor encodes a (score, user_id) keyset cursor.
func FormatCursor(score int64, id uuid.UUID) string {
	return fmt.Sprintf("%d:%s", score, id.String())
}

// ParseCursor decodes a cursor. ok=false means "start from the top".
func ParseCursor(cursor string) (score int64, id uuid.UUID, ok bool) {
	scoreStr, idStr, found := strings.Cut(cursor, ":")
	if !found {
		return 0, uuid.Nil, false
	}
	parsedScore, err := strconv.ParseInt(scoreStr, 10, 64)
	if err != nil {
		return 0, uuid.Nil, false
	}
	parsedID, err := uuid.Parse(idStr)
	if err != nil {
		return 0, uuid.Nil, false
	}
	return parsedScore, parsedID, true
}

// GetRanking returns a page of the global leaderboard. The first page is served
// from the Redis sorted set when available; every page has a deterministic
// PostgreSQL keyset fallback.
func (s *Service) GetRanking(ctx context.Context, cursor string, pageSize int) (models.RankingResponse, error) {
	if pageSize < 1 {
		pageSize = 50
	}
	if pageSize > s.cfg.RankingPageSize {
		pageSize = s.cfg.RankingPageSize
	}

	cacheKey := fmt.Sprintf("ranking:v1:%s:%d", cursor, pageSize)
	if raw, ok := s.cache.Get(cacheKey); ok {
		var cached models.RankingResponse
		if err := json.Unmarshal(raw, &cached); err == nil {
			return cached, nil
		}
	}

	var (
		resp models.RankingResponse
		err  error
	)

	if cursor == "" {
		if redisResp, redisErr := s.rankingFromRedis(ctx, pageSize); redisErr == nil && redisResp != nil {
			resp = *redisResp
		}
	}
	if resp.Entries == nil {
		resp, err = s.rankingFromDB(ctx, cursor, pageSize)
		if err != nil {
			return models.RankingResponse{}, err
		}
	}

	if raw, err := json.Marshal(resp); err == nil {
		s.cache.Set(cacheKey, raw, s.cfg.RankingCacheTTL)
	}
	return resp, nil
}

func (s *Service) rankingFromRedis(ctx context.Context, pageSize int) (*models.RankingResponse, error) {
	if s.rdb == nil {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()

	raw, err := s.rdb.ZRevRangeWithScores(ctx, rankingKey, 0, int64(pageSize)).Result()
	if err != nil {
		return nil, err
	}
	if len(raw) == 0 {
		return nil, nil
	}

	hasNext := len(raw) > pageSize
	if hasNext {
		raw = raw[:pageSize]
	}

	ids := make([]uuid.UUID, 0, len(raw))
	scores := make(map[uuid.UUID]int64, len(raw))
	for _, z := range raw {
		id, err := uuid.Parse(fmt.Sprint(z.Member))
		if err != nil {
			continue
		}
		ids = append(ids, id)
		scores[id] = int64(z.Score)
	}

	names, err := s.store.UserNames(ctx, ids)
	if err != nil {
		return nil, err
	}

	entries := make([]models.RankingEntry, 0, len(ids))
	for i, id := range ids {
		entries = append(entries, models.RankingEntry{
			Rank:   i + 1,
			UserID: id,
			Name:   names[id],
			Score:  scores[id],
		})
	}

	var next *string
	if hasNext && len(ids) > 0 {
		last := ids[len(ids)-1]
		c := FormatCursor(scores[last], last)
		next = &c
	}
	if entries == nil {
		entries = []models.RankingEntry{}
	}
	return &models.RankingResponse{
		Entries:    entries,
		NextCursor: next,
		Source:     "redis",
		PageSize:   pageSize,
	}, nil
}

func (s *Service) rankingFromDB(ctx context.Context, cursor string, pageSize int) (models.RankingResponse, error) {
	var cursorScore *int64
	var cursorID *uuid.UUID
	if score, id, ok := ParseCursor(cursor); ok {
		cursorScore, cursorID = &score, &id
	}

	rows, err := s.store.RankingRows(ctx, cursorScore, cursorID, pageSize+1)
	if err != nil {
		return models.RankingResponse{}, err
	}

	hasNext := len(rows) > pageSize
	if hasNext {
		rows = rows[:pageSize]
	}

	ids := make([]uuid.UUID, 0, len(rows))
	for _, r := range rows {
		ids = append(ids, r.UserID)
	}
	names, err := s.store.UserNames(ctx, ids)
	if err != nil {
		return models.RankingResponse{}, err
	}

	entries := make([]models.RankingEntry, 0, len(rows))
	for i, r := range rows {
		entries = append(entries, models.RankingEntry{
			Rank:             i + 1,
			UserID:           r.UserID,
			Name:             names[r.UserID],
			Score:            r.RankingScore,
			TotalDebited:     r.TotalDebited,
			TransactionCount: r.TransactionCount,
		})
	}

	var next *string
	if hasNext && len(rows) > 0 {
		last := rows[len(rows)-1]
		c := FormatCursor(last.RankingScore, last.UserID)
		next = &c
	}

	// Mirror the database into Redis for subsequent first-page reads.
	go func() {
		warmCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := s.WarmRanking(warmCtx); err != nil {
			s.log.Warn("redis ranking warm-up failed", "error", err)
		}
	}()

	return models.RankingResponse{
		Entries:    entries,
		NextCursor: next,
		Source:     "db",
		PageSize:   pageSize,
	}, nil
}

// WarmRanking copies all snapshot scores into the Redis sorted set.
func (s *Service) WarmRanking(ctx context.Context) error {
	if s.rdb == nil {
		return nil
	}
	scores, err := s.store.AllScores(ctx)
	if err != nil {
		return err
	}
	if len(scores) == 0 {
		return nil
	}

	zs := make([]redis.Z, 0, len(scores))
	for id, score := range scores {
		zs = append(zs, redis.Z{Score: float64(score), Member: id.String()})
		if len(zs) == 500 {
			if err := s.rdb.ZAdd(ctx, rankingKey, zs...).Err(); err != nil {
				return err
			}
			zs = zs[:0]
		}
	}
	if len(zs) > 0 {
		return s.rdb.ZAdd(ctx, rankingKey, zs...).Err()
	}
	return nil
}

func redisZ(id uuid.UUID, score int64) redis.Z {
	return redis.Z{Score: float64(score), Member: id.String()}
}
