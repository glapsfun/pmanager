package main

import (
	"fmt"
	"net/http"
)

// ordersCSV serves a customer's order history as a CSV file.
func ordersCSV(w http.ResponseWriter, r *http.Request) {
	orders, err := fetchOrders(r.URL.Query().Get("customer"))
	if err != nil {
		http.Error(w, "orders unavailable", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "text/csv")
	w.Header().Set("Content-Disposition", `attachment; filename="orders.csv"`)
	fmt.Fprintln(w, "id,total")
	for _, o := range orders {
		fmt.Fprintln(w, csvRow(o))
	}
}
