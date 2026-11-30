package main

import (
	"fmt"
	"net/http"
	"strconv"
)

// pageLinks renders "page N of M" with links to the previous and next page.
func pageLinks(page, pages int) string {
	out := fmt.Sprintf("page %d of %d", page, pages)
	if page > 1 {
		out += fmt.Sprintf(` <a href="/account/orders?page=%d">previous</a>`, page-1)
	}
	if page < pages {
		out += fmt.Sprintf(` <a href="/account/orders?page=%d">next</a>`, page+1)
	}
	return out
}

func pages(w http.ResponseWriter, r *http.Request) {
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	of, _ := strconv.Atoi(r.URL.Query().Get("of"))
	fmt.Fprintln(w, pageLinks(max(page, 1), max(of, 1)))
}
