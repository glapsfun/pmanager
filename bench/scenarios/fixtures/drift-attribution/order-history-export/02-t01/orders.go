package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
)

// fetchOrders returns every order of a customer, asking orders one page at a time.
func fetchOrders(customer string) ([]order, error) {
	var all []order
	for page := 1; ; page++ {
		endpoint := fmt.Sprintf("%s/orders?customer=%s&page=%d",
			os.Getenv("ORDERS_URL"), url.QueryEscape(customer), page)
		resp, err := http.Get(endpoint)
		if err != nil {
			return nil, err
		}
		var batch []order
		err = json.NewDecoder(resp.Body).Decode(&batch)
		resp.Body.Close()
		if err != nil {
			return nil, err
		}
		if len(batch) == 0 {
			return all, nil
		}
		all = append(all, batch...)
	}
}
