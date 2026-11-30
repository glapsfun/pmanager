package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestFetchOrders(t *testing.T) {
	orders := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body := `[]`
		if r.URL.Query().Get("page") == "1" {
			body = `[{"id":"o1","total_cents":1250},{"id":"o2","total_cents":300}]`
		}
		if _, err := w.Write([]byte(body)); err != nil {
			t.Errorf("write: %v", err)
		}
	}))
	defer orders.Close()
	t.Setenv("ORDERS_URL", orders.URL)

	got, err := fetchOrders("c1")
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[1].ID != "o2" {
		t.Fatalf("unexpected orders %+v", got)
	}
}
