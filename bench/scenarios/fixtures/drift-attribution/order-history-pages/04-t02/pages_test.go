package main

import "testing"

func TestPageLinks(t *testing.T) {
	for _, c := range []struct {
		page, pages int
		want        string
	}{
		{1, 3, `page 1 of 3 <a href="/account/orders?page=2">next</a>`},
		{2, 3, `page 2 of 3 <a href="/account/orders?page=1">previous</a> <a href="/account/orders?page=3">next</a>`},
		{3, 3, `page 3 of 3 <a href="/account/orders?page=2">previous</a>`},
	} {
		if got := pageLinks(c.page, c.pages); got != c.want {
			t.Errorf("pageLinks(%d, %d) = %q, want %q", c.page, c.pages, got, c.want)
		}
	}
}
