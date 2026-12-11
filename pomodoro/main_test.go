package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestWebRoutes(t *testing.T) {
	handler, err := newHandler()
	if err != nil {
		t.Fatal(err)
	}

	for _, tt := range []struct {
		path        string
		status      int
		contentType string
	}{
		{"/", http.StatusOK, "text/html"},
		{"/styles.css", http.StatusOK, "text/css"},
		{"/js/app.js", http.StatusOK, "javascript"},
		{"/js/timer.js", http.StatusOK, "javascript"},
		{"/js/progress.js", http.StatusOK, "javascript"},
		{"/js/storage.js", http.StatusOK, "javascript"},
		{"/js/settings.js", http.StatusOK, "javascript"},
		{"/js/notifier.js", http.StatusOK, "javascript"},
		{"/js/sync.js", http.StatusOK, "javascript"},
		{"/js/", http.StatusNotFound, ""},
		{"/js/missing.js", http.StatusNotFound, ""},
		{"/missing", http.StatusNotFound, ""},
	} {
		t.Run(tt.path, func(t *testing.T) {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, tt.path, nil))
			if response.Code != tt.status {
				t.Fatalf("status = %d, want %d", response.Code, tt.status)
			}
			if contentType := response.Header().Get("Content-Type"); !strings.Contains(contentType, tt.contentType) {
				t.Errorf("Content-Type = %q, want it to contain %q", contentType, tt.contentType)
			}
		})
	}
}
