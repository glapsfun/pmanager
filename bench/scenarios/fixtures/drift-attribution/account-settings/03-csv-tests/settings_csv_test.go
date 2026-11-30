package main

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSettingsCSVHeader(t *testing.T) {
	rec := httptest.NewRecorder()
	settingsCSV(rec, httptest.NewRequest("GET", "/account/settings.csv?customer=c1", nil))
	if rec.Code != 200 {
		t.Fatalf("GET /account/settings.csv returned %d", rec.Code)
	}
	if !strings.HasPrefix(rec.Body.String(), "key,value\n") {
		t.Fatalf("missing key,value header in %q", rec.Body.String())
	}
}
