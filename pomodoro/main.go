package main

import (
	"embed"
	"flag"
	"io/fs"
	"log"
	"net/http"
	"time"
)

//go:embed web
var webFiles embed.FS

func newHandler() (http.Handler, error) {
	web, err := fs.Sub(webFiles, "web")
	if err != nil {
		return nil, err
	}

	files := http.FileServerFS(web)
	mux := http.NewServeMux()
	mux.Handle("GET /{$}", files)
	mux.Handle("GET /styles.css", files)
	mux.Handle("GET /js/{name}", files)
	return mux, nil
}

func main() {
	addr := flag.String("addr", "127.0.0.1:8080", "HTTPサーバーの待ち受けアドレス")
	flag.Parse()

	handler, err := newHandler()
	if err != nil {
		log.Fatal(err)
	}

	server := &http.Server{
		Addr:              *addr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
	}
	log.Printf("ポモドーロタイマー: http://%s", *addr)
	log.Fatal(server.ListenAndServe())
}
