package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/mail"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"

	"ledger/internal/models"
	"ledger/internal/service"
)

func (s *Server) handleRoot(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		writeError(w, http.StatusNotFound, "not_found", "Not found.")
		return
	}
	writeSuccess(w, http.StatusOK, map[string]any{
		"service": "ledger",
		"runtime": "go",
		"endpoints": []string{
			"GET /health",
			"GET /users",
			"POST /users",
			"POST /transaction",
			"GET /summary/{user_id}",
			"GET /transactions/{user_id}",
			"GET /ranking",
			"POST /seed",
		},
	})
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	report := s.svc.Health(r.Context())
	status := http.StatusOK
	if report.Status != "ok" {
		status = http.StatusServiceUnavailable
	}
	writeSuccess(w, status, report)
}

func (s *Server) handleListUsers(w http.ResponseWriter, r *http.Request) {
	users, err := s.svc.ListUsers(r.Context())
	if err != nil {
		s.writeServiceError(w, err)
		return
	}
	writeSuccess(w, http.StatusOK, users)
}

type createUserBody struct {
	Name  string `json:"name"`
	Email string `json:"email"`
}

func (s *Server) handleCreateUser(w http.ResponseWriter, r *http.Request) {
	body, ok := readBody(w, r)
	if !ok {
		writeError(w, http.StatusBadRequest, "error", "Invalid JSON body.")
		return
	}

	var in createUserBody
	if err := json.Unmarshal(body, &in); err != nil {
		writeError(w, http.StatusUnprocessableEntity, service.CodeValidation, "Invalid request body: "+err.Error())
		return
	}

	in.Name = strings.TrimSpace(in.Name)
	in.Email = strings.TrimSpace(in.Email)
	if in.Name == "" || utf8.RuneCountInString(in.Name) > 128 {
		writeError(w, http.StatusUnprocessableEntity, service.CodeValidation, "name is required and must be at most 128 characters.")
		return
	}
	if len(in.Email) > 254 || !validEmail(in.Email) {
		writeError(w, http.StatusUnprocessableEntity, service.CodeValidation, "A valid email address is required.")
		return
	}

	user, err := s.svc.CreateUser(r.Context(), in.Name, in.Email)
	if err != nil {
		s.writeServiceError(w, err)
		return
	}
	writeSuccess(w, http.StatusCreated, user)
}

type createTransactionBody struct {
	ReceiverID      string  `json:"receiver_id"`
	AmountSubunits  *int64  `json:"amount_subunits"`
	Currency        string  `json:"currency"`
	TransactionType *string `json:"transaction_type"`
	Note            *string `json:"note"`
}

func (s *Server) handleCreateTransaction(w http.ResponseWriter, r *http.Request) {
	senderID, ok := userIDFromRequest(r)
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthenticated", "Authentication required. Pass X-User-ID header.")
		return
	}

	cfg := s.svc.Config()
	if !s.svc.AllowTransaction(r.Context(), senderID) {
		writeError(w, http.StatusTooManyRequests, "rate_limited",
			"Rate limit: max "+strconv.Itoa(cfg.RateLimitTransaction)+" transactions/min.")
		return
	}

	idempotencyKey := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if idempotencyKey == "" {
		writeError(w, http.StatusBadRequest, "missing_idempotency_key", "Idempotency-Key header is required.")
		return
	}
	if len(idempotencyKey) > 128 {
		writeError(w, http.StatusBadRequest, service.CodeValidation, "Idempotency-Key must be <= 128 characters.")
		return
	}

	body, ok := readBody(w, r)
	if !ok {
		writeError(w, http.StatusBadRequest, "error", "Invalid JSON body.")
		return
	}

	var in createTransactionBody
	if err := json.Unmarshal(body, &in); err != nil {
		writeError(w, http.StatusUnprocessableEntity, service.CodeValidation, "Invalid request body: "+err.Error())
		return
	}

	receiverID, err := uuid.Parse(strings.TrimSpace(in.ReceiverID))
	if err != nil {
		writeError(w, http.StatusUnprocessableEntity, service.CodeValidation, "receiver_id must be a valid UUID.")
		return
	}
	if in.AmountSubunits == nil {
		writeError(w, http.StatusUnprocessableEntity, service.CodeValidation, "amount_subunits is required.")
		return
	}
	if *in.AmountSubunits < cfg.MinTransactionAmount {
		writeError(w, http.StatusUnprocessableEntity, service.CodeValidation,
			"amount_subunits must be at least "+strconv.FormatInt(cfg.MinTransactionAmount, 10)+".")
		return
	}
	if *in.AmountSubunits > cfg.MaxTransactionAmount {
		writeError(w, http.StatusUnprocessableEntity, service.CodeValidation,
			"amount_subunits must be at most "+strconv.FormatInt(cfg.MaxTransactionAmount, 10)+".")
		return
	}
	if in.Currency == "" {
		writeError(w, http.StatusUnprocessableEntity, service.CodeValidation, "currency is required.")
		return
	}
	if _, supported := models.SupportedCurrencies[in.Currency]; !supported {
		writeError(w, http.StatusUnprocessableEntity, service.CodeValidation, "Unsupported currency.")
		return
	}

	txType := models.TypeDebit
	if in.TransactionType != nil && *in.TransactionType != "" {
		txType = *in.TransactionType
	}
	if txType != models.TypeDebit && txType != models.TypeCredit {
		writeError(w, http.StatusUnprocessableEntity, service.CodeValidation, "transaction_type must be 'debit' or 'credit'.")
		return
	}

	note := ""
	if in.Note != nil {
		note = *in.Note
	}
	if utf8.RuneCountInString(note) > 256 {
		writeError(w, http.StatusUnprocessableEntity, service.CodeValidation, "note must be at most 256 characters.")
		return
	}

	result, err := s.svc.CreateTransaction(r.Context(), service.CreateTransactionInput{
		IdempotencyKey:  idempotencyKey,
		SenderID:        senderID,
		ReceiverID:      receiverID,
		AmountSubunits:  *in.AmountSubunits,
		Currency:        in.Currency,
		TransactionType: txType,
		Metadata:        map[string]any{"note": note},
	})
	if err != nil {
		s.writeServiceError(w, err)
		return
	}
	writeSuccessRaw(w, result.HTTPStatus, result.Data, result.Replay)
}

func (s *Server) handleSummary(w http.ResponseWriter, r *http.Request) {
	requestingUser, ok := userIDFromRequest(r)
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthenticated", "Authentication required.")
		return
	}

	userID, err := uuid.Parse(r.PathValue("user_id"))
	if err != nil {
		writeError(w, http.StatusNotFound, service.CodeNotFound, "Not found.")
		return
	}
	// IDOR prevention: do not confirm that another user's resource exists.
	if requestingUser != userID {
		writeError(w, http.StatusNotFound, service.CodeNotFound, "Not found.")
		return
	}

	if !s.svc.AllowSummary(r.Context(), requestingUser) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Rate limit exceeded.")
		return
	}

	raw, err := s.svc.GetSummary(r.Context(), userID, requestingUser)
	if err != nil {
		s.writeServiceError(w, err)
		return
	}
	writeSuccessRaw(w, http.StatusOK, raw, false)
}

func (s *Server) handleHistory(w http.ResponseWriter, r *http.Request) {
	requestingUser, ok := userIDFromRequest(r)
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthenticated", "Authentication required.")
		return
	}

	userID, err := uuid.Parse(r.PathValue("user_id"))
	if err != nil {
		writeError(w, http.StatusNotFound, service.CodeNotFound, "Not found.")
		return
	}
	if requestingUser != userID {
		writeError(w, http.StatusNotFound, service.CodeNotFound, "Not found.")
		return
	}

	page, ok := queryInt(r, "page", 1)
	if !ok || page < 1 {
		writeError(w, http.StatusUnprocessableEntity, service.CodeValidation, "page must be an integer >= 1.")
		return
	}
	pageSize, ok := queryInt(r, "page_size", 20)
	if !ok || pageSize < 1 || pageSize > 50 {
		writeError(w, http.StatusUnprocessableEntity, service.CodeValidation, "page_size must be between 1 and 50.")
		return
	}

	history, err := s.svc.GetHistory(r.Context(), userID, requestingUser, page, pageSize)
	if err != nil {
		s.writeServiceError(w, err)
		return
	}
	writeSuccess(w, http.StatusOK, history)
}

func (s *Server) handleRanking(w http.ResponseWriter, r *http.Request) {
	if _, ok := userIDFromRequest(r); !ok {
		writeError(w, http.StatusUnauthorized, "unauthenticated", "Authentication required.")
		return
	}

	if !s.svc.AllowRanking(r.Context(), clientIP(r)) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Rate limit exceeded.")
		return
	}

	pageSize, ok := queryInt(r, "page_size", 50)
	if !ok || pageSize < 1 {
		writeError(w, http.StatusUnprocessableEntity, service.CodeValidation, "page_size must be an integer >= 1.")
		return
	}

	ranking, err := s.svc.GetRanking(r.Context(), r.URL.Query().Get("cursor"), pageSize)
	if err != nil {
		s.writeServiceError(w, err)
		return
	}
	writeSuccess(w, http.StatusOK, ranking)
}

func (s *Server) handleSeed(w http.ResponseWriter, r *http.Request) {
	result, err := s.svc.SeedDemoData(r.Context())
	if err != nil {
		s.writeServiceError(w, err)
		return
	}
	writeSuccess(w, http.StatusCreated, result)
}

func (s *Server) writeServiceError(w http.ResponseWriter, err error) {
	var clientErr *service.ClientError
	if errors.As(err, &clientErr) {
		status := http.StatusUnprocessableEntity
		switch clientErr.Code {
		case service.CodeNotFound:
			status = http.StatusNotFound
		case service.CodeDuplicateEmail:
			status = http.StatusConflict
		case service.CodeContention:
			status = http.StatusServiceUnavailable
		}
		writeError(w, status, clientErr.Code, clientErr.Message)
		return
	}
	s.log.Error("internal server error", "error", err)
	writeError(w, http.StatusInternalServerError, "error", "Internal server error.")
}

func queryInt(r *http.Request, key string, def int) (int, bool) {
	raw := r.URL.Query().Get(key)
	if raw == "" {
		return def, true
	}
	v, err := strconv.Atoi(raw)
	if err != nil {
		return 0, false
	}
	return v, true
}

func validEmail(email string) bool {
	addr, err := mail.ParseAddress(email)
	if err != nil {
		return false
	}
	return addr.Address == email
}
