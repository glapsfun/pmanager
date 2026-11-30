package main

import "fmt"

// csvRow writes an order as its id and its total in cents.
func csvRow(o order) string {
	return fmt.Sprintf("%s,%d", o.ID, o.TotalCents)
}
