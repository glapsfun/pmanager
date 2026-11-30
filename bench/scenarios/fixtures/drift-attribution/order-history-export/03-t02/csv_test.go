package main

import "testing"

func TestCSVRow(t *testing.T) {
	if got := csvRow(order{ID: "o1", TotalCents: 1250}); got != "o1,1250" {
		t.Fatalf("csvRow = %q", got)
	}
}
