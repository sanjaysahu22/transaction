package httpapi

import (
	"log/slog"
	"net/http"

	"ledger/internal/service"
)

// Server holds the HTTP dependencies.
type Server struct {
	svc *service.Service
	log *slog.Logger
}

// NewServer constructs the HTTP API.
func NewServer(svc *service.Service, log *slog.Logger) *Server {
	return &Server{svc: svc, log: log}
}

// Handler returns the fully-wrapped router.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /health", s.handleHealth)
	mux.HandleFunc("GET /users", s.handleListUsers)
	mux.HandleFunc("POST /users", s.handleCreateUser)
	mux.HandleFunc("POST /transaction", s.handleCreateTransaction)
	mux.HandleFunc("GET /summary/{user_id}", s.handleSummary)
	mux.HandleFunc("GET /transactions/{user_id}", s.handleHistory)
	mux.HandleFunc("GET /ranking", s.handleRanking)
	mux.HandleFunc("POST /seed", s.handleSeed)
	mux.HandleFunc("GET /", s.handleRoot)

	return s.recoverPanics(s.logRequests(s.cors(mux)))
}
