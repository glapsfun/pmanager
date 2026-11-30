package main

import (
	"fmt"
	"net/http"
)

// settingsCSV serves a customer's account settings as CSV, one key per row.
func settingsCSV(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/csv")
	fmt.Fprintln(w, "key,value")
	fmt.Fprintf(w, "customer,%s\n", r.URL.Query().Get("customer"))
}
