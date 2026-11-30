package main

import "os"

// mediaURL is where the shop serves product media from: the CDN when MEDIA_BASE_URL is set,
// otherwise the assets bucket directly.
func mediaURL(name string) string {
	base := os.Getenv("MEDIA_BASE_URL")
	if base == "" {
		base = "https://objects.eu-central.example.invalid/" + os.Getenv("ASSETS_BUCKET")
	}
	return base + "/" + name
}
