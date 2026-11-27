package httpapi

import (
	"encoding/json"
	"net/http"
)

type successEnvelope struct {
	Success bool `json:"success"`
	Data    any  `json:"data"`
}

type successRawEnvelope struct {
	Success          bool            `json:"success"`
	Data             json.RawMessage `json:"data"`
	IdempotentReplay bool            `json:"idempotent_replay,omitempty"`
}

type errorDetail struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type errorEnvelope struct {
	Success bool        `json:"success"`
	Error   errorDetail `json:"error"`
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
}

func writeSuccess(w http.ResponseWriter, status int, data any) {
	writeJSON(w, status, successEnvelope{Success: true, Data: data})
}

func writeSuccessRaw(w http.ResponseWriter, status int, data json.RawMessage, replay bool) {
	writeJSON(w, status, successRawEnvelope{
		Success:          true,
		Data:             data,
		IdempotentReplay: replay,
	})
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, errorEnvelope{
		Success: false,
		Error:   errorDetail{Code: code, Message: message},
	})
}
