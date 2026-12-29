package assets

import (
	"embed"
	"io"
	"io/fs"
	"net/http"
	"path"
	"path/filepath"
	"strings"
)

//go:embed all:dist
var embeddedFS embed.FS

var mimeTypes = map[string]string{
	".html":  "text/html; charset=utf-8",
	".js":    "application/javascript; charset=utf-8",
	".mjs":   "application/javascript; charset=utf-8",
	".css":   "text/css; charset=utf-8",
	".svg":   "image/svg+xml",
	".png":   "image/png",
	".jpg":   "image/jpeg",
	".jpeg":  "image/jpeg",
	".webp":  "image/webp",
	".gif":   "image/gif",
	".json":  "application/json; charset=utf-8",
	".ico":   "image/x-icon",
	".woff":  "font/woff",
	".woff2": "font/woff2",
	".ttf":   "font/ttf",
	".map":   "application/json; charset=utf-8",
	".txt":   "text/plain; charset=utf-8",
}

type Handler struct {
	dist fs.FS
}

func NewHandler() (*Handler, error) {
	sub, err := fs.Sub(embeddedFS, "dist")
	if err != nil {
		return nil, err
	}
	return &Handler{dist: sub}, nil
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	rawPath := r.URL.Path
	cleanPath := path.Clean("/" + rawPath)
	relPath := "index.html"
	if cleanPath != "/" {
		relPath = strings.TrimPrefix(cleanPath, "/")
	}

	if h.tryServeFile(w, r, relPath) {
		return
	}

	hasExt := filepath.Ext(relPath) != ""
	isGetOrHead := r.Method == http.MethodGet || r.Method == http.MethodHead

	if !hasExt && isGetOrHead {
		if h.tryServeFile(w, r, "index.html") {
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		if r.Method != http.MethodHead {
			_, _ = w.Write([]byte("app-hub local gateway is running (UI assets not built)"))
		}
		return
	}

	http.NotFound(w, r)
}

func (h *Handler) tryServeFile(w http.ResponseWriter, r *http.Request, relPath string) bool {
	if relPath == "" || relPath == "." || strings.HasPrefix(relPath, "..") {
		return false
	}
	f, err := h.dist.Open(relPath)
	if err != nil {
		return false
	}
	defer f.Close()

	info, err := f.Stat()
	if err != nil || info.IsDir() {
		return false
	}

	ext := strings.ToLower(path.Ext(relPath))
	ct, ok := mimeTypes[ext]
	if !ok {
		ct = "application/octet-stream"
	}

	w.Header().Set("Content-Type", ct)
	if ext == ".html" {
		w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		w.Header().Set("Pragma", "no-cache")
		w.Header().Set("Expires", "0")
	} else if strings.HasPrefix(relPath, "assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}

	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = io.Copy(w, f)
	}
	return true
}
