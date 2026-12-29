package favicon

import (
	"container/list"
	"context"
	"errors"
	"html"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	defaultTimeout        = 3 * time.Second
	maxRedirects          = 5
	maxHTMLBytes          = 64 * 1024
	maxDataURLLength      = 32 * 1024
	maxCandidates         = 10
	faviconCacheMaxEntry  = 200
	faviconHTMLTTL        = 10 * time.Minute
	faviconFallbackTTL    = 60 * time.Second
)

var (
	ErrInvalidTarget = errors.New("invalid target url")
	ErrBlockedTarget = errors.New("target host is blocked")
)

type ResolutionResult struct {
	TargetURL string   `json:"targetUrl"`
	Icons     []string `json:"icons"`
	Source    string   `json:"source"`
}

var blockedMetadataHosts = map[string]bool{
	"169.254.169.254":         true,
	"100.100.100.200":         true,
	"fd00:ec2::254":           true,
	"metadata":                true,
	"instance-data":           true,
	"metadata.google.internal": true,
	"metadata.goog":           true,
	"metadata.azure.internal": true,
	"metadata.aliyun.com":     true,
	"metadata.tencentyun.com": true,
}

var (
	ipv4LinkLocalRe     = regexp.MustCompile(`^169\.254\.\d{1,3}\.\d{1,3}$`)
	ipv6MappedLinkRe    = regexp.MustCompile(`^::ffff:(?:169\.254\.|a9fe:)`)
	commentRe           = regexp.MustCompile(`<!--[\s\S]*?-->`)
	scriptTagRe         = regexp.MustCompile(`(?is)<script\b[^>]*>[\s\S]*?</script>`)
	styleTagRe          = regexp.MustCompile(`(?is)<style\b[^>]*>[\s\S]*?</style>`)
	baseTagRe           = regexp.MustCompile(`(?i)<base\b((?:"[^"]*"|'[^']*'|[^'">])*)>`)
	linkTagRe           = regexp.MustCompile(`(?i)<link\b((?:"[^"]*"|'[^']*'|[^'">])*)>`)
	attrRe              = regexp.MustCompile(`([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>` + "`" + `]+)))?`)
	safeDataImageRe     = regexp.MustCompile(`(?i)^data:image/(?:svg\+xml|png|x-icon|vnd\.microsoft\.icon|jpeg|jpg|gif|webp|avif)(?:;[^,]*)?,`)
	dataScriptTagRe     = regexp.MustCompile(`(?i)<script\b`)
	iconSizesDimRe      = regexp.MustCompile(`^(\d+)x(\d+)$`)
	headEndRe           = regexp.MustCompile(`(?i)</head\s*>`)
	bodyStartRe         = regexp.MustCompile(`(?i)<body[\s>]`)
	htmlContentTypeRe   = regexp.MustCompile(`(?i)\b(?:text/html|application/xhtml\+xml)\b`)
)

func IsBlockedHostname(hostname string) bool {
	normalized := strings.ToLower(strings.TrimSpace(hostname))
	normalized = strings.TrimPrefix(normalized, "[")
	normalized = strings.TrimSuffix(normalized, "]")
	normalized = strings.TrimRight(normalized, ".")
	if normalized == "" {
		return true
	}
	if blockedMetadataHosts[normalized] || strings.HasSuffix(normalized, ".metadata.google.internal") {
		return true
	}
	if ipv4LinkLocalRe.MatchString(normalized) || ipv6MappedLinkRe.MatchString(normalized) {
		return true
	}
	if addr, err := netip.ParseAddr(normalized); err == nil {
		if addr.Unmap().IsLinkLocalUnicast() {
			return true
		}
		if addr.String() == "100.100.100.200" || addr.String() == "fd00:ec2::254" {
			return true
		}
	}
	return false
}

func ValidateTargetURL(rawURL string, baseURL string) (*url.URL, error) {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return nil, ErrInvalidTarget
	}
	var parsed *url.URL
	var err error
	if baseURL != "" {
		baseParsed, bErr := url.Parse(baseURL)
		if bErr != nil {
			return nil, ErrInvalidTarget
		}
		rel, rErr := url.Parse(trimmed)
		if rErr != nil {
			return nil, ErrInvalidTarget
		}
		parsed = baseParsed.ResolveReference(rel)
	} else {
		parsed, err = url.Parse(trimmed)
		if err != nil {
			return nil, ErrInvalidTarget
		}
	}

	scheme := strings.ToLower(parsed.Scheme)
	if (scheme != "http" && scheme != "https") || parsed.Hostname() == "" {
		return nil, ErrInvalidTarget
	}
	parsed.User = nil
	if IsBlockedHostname(parsed.Hostname()) {
		return nil, ErrBlockedTarget
	}
	return parsed, nil
}

func resolveSubpathDirectory(pathname string) string {
	if pathname == "" || pathname == "/" {
		return ""
	}
	if strings.HasSuffix(pathname, "/") {
		return pathname
	}
	lastSlash := strings.LastIndex(pathname, "/")
	lastSegment := pathname[lastSlash+1:]
	if lastSegment != "" && !strings.Contains(lastSegment, ".") {
		return pathname + "/"
	}
	if lastSlash >= 0 {
		parent := pathname[:lastSlash+1]
		if parent != "" && parent != "/" {
			return parent
		}
	}
	return ""
}

func BuildStandardCandidates(rawTargetURL string) []string {
	parsed, err := ValidateTargetURL(rawTargetURL, "")
	if err != nil {
		return nil
	}
	origin := parsed.Scheme + "://" + parsed.Host
	subpath := resolveSubpathDirectory(parsed.Path)

	var candidates []string
	seen := make(map[string]bool)
	add := func(c string) {
		if !seen[c] {
			seen[c] = true
			candidates = append(candidates, c)
		}
	}
	if subpath != "" {
		add(origin + subpath + "favicon.svg")
		add(origin + subpath + "favicon.ico")
		add(origin + subpath + "favicon.png")
	}
	add(origin + "/favicon.svg")
	add(origin + "/favicon.ico")
	add(origin + "/favicon.png")
	add(origin + "/apple-touch-icon.png")
	return candidates
}

func parseTagAttributes(attrText string) map[string]string {
	attrs := make(map[string]string)
	matches := attrRe.FindAllStringSubmatch(attrText, -1)
	for _, m := range matches {
		key := strings.ToLower(m[1])
		val := m[2]
		if val == "" {
			val = m[3]
		}
		if val == "" {
			val = m[4]
		}
		attrs[key] = html.UnescapeString(strings.TrimSpace(val))
	}
	return attrs
}

func sanitizeExtractedIconHref(rawHref, baseURL string) string {
	trimmed := strings.TrimSpace(rawHref)
	if trimmed == "" || trimmed == "#" {
		return ""
	}
	if len(trimmed) >= 5 && strings.EqualFold(trimmed[:5], "data:") {
		if len(trimmed) > maxDataURLLength {
			return ""
		}
		if !safeDataImageRe.MatchString(trimmed) {
			return ""
		}
		if dataScriptTagRe.MatchString(trimmed) {
			return ""
		}
		return trimmed
	}
	resolved, err := ValidateTargetURL(trimmed, baseURL)
	if err != nil {
		return ""
	}
	return resolved.String()
}

func parseMaxIconSize(sizesVal string) int {
	trimmed := strings.ToLower(strings.TrimSpace(sizesVal))
	if trimmed == "" {
		return -1
	}
	if trimmed == "any" {
		return 512
	}
	maxDim := -1
	for _, tok := range strings.Fields(trimmed) {
		if m := iconSizesDimRe.FindStringSubmatch(tok); len(m) == 3 {
			w, _ := strconv.Atoi(m[1])
			h, _ := strconv.Atoi(m[2])
			d := w
			if h > d {
				d = h
			}
			if d > maxDim {
				maxDim = d
			}
		}
	}
	return maxDim
}

func isSvgCandidate(candidateURL, typeAttr string) bool {
	if typeAttr != "" && strings.Contains(strings.ToLower(typeAttr), "image/svg+xml") {
		return true
	}
	if len(candidateURL) >= 18 && strings.EqualFold(candidateURL[:18], "data:image/svg+xml") {
		return true
	}
	if u, err := url.Parse(candidateURL); err == nil {
		return strings.HasSuffix(strings.ToLower(u.Path), ".svg")
	}
	return false
}

type rankedCandidate struct {
	url      string
	priority int
	size     int
	order    int
}

func ExtractCandidatesFromHTML(rawHTML, baseURL string) []string {
	if rawHTML == "" {
		return nil
	}
	cleaned := commentRe.ReplaceAllString(rawHTML, "")
	cleaned = scriptTagRe.ReplaceAllString(cleaned, "")
	cleaned = styleTagRe.ReplaceAllString(cleaned, "")

	effectiveBase := baseURL
	if bm := baseTagRe.FindStringSubmatch(cleaned); len(bm) == 2 {
		baseAttrs := parseTagAttributes(bm[1])
		if baseAttrs["href"] != "" {
			if resolved, err := ValidateTargetURL(baseAttrs["href"], baseURL); err == nil {
				effectiveBase = resolved.String()
			}
		}
	}

	var ranked []rankedCandidate
	order := 0
	for _, lm := range linkTagRe.FindAllStringSubmatch(cleaned, -1) {
		attrs := parseTagAttributes(lm[1])
		relRaw := attrs["rel"]
		hrefRaw := attrs["href"]
		if relRaw == "" || hrefRaw == "" {
			continue
		}

		priority := -1
		for _, tok := range strings.Fields(strings.ToLower(relRaw)) {
			switch tok {
			case "icon":
				if priority == -1 || 1 < priority {
					priority = 1
				}
			case "fluid-icon":
				if priority == -1 || 2 < priority {
					priority = 2
				}
			case "apple-touch-icon", "apple-touch-icon-precomposed":
				if priority == -1 || 3 < priority {
					priority = 3
				}
			case "mask-icon":
				if priority == -1 || 4 < priority {
					priority = 4
				}
			}
		}
		if priority == -1 {
			continue
		}

		safeURL := sanitizeExtractedIconHref(hrefRaw, effectiveBase)
		if safeURL == "" {
			continue
		}

		if priority == 1 && isSvgCandidate(safeURL, attrs["type"]) {
			priority = 0
		}

		ranked = append(ranked, rankedCandidate{
			url:      safeURL,
			priority: priority,
			size:     parseMaxIconSize(attrs["sizes"]),
			order:    order,
		})
		order++
	}

	sort.Slice(ranked, func(i, j int) bool {
		if ranked[i].priority != ranked[j].priority {
			return ranked[i].priority < ranked[j].priority
		}
		if ranked[i].size != ranked[j].size {
			return ranked[i].size > ranked[j].size
		}
		return ranked[i].order < ranked[j].order
	})

	dedup := make([]string, 0, len(ranked))
	seen := make(map[string]bool)
	for _, r := range ranked {
		if !seen[r.url] {
			seen[r.url] = true
			dedup = append(dedup, r.url)
		}
	}
	return dedup
}

func readHeadHTMLBounded(resp *http.Response) string {
	ct := resp.Header.Get("content-type")
	if ct != "" && !htmlContentTypeRe.MatchString(ct) {
		return ""
	}
	if resp.Body == nil {
		return ""
	}

	buf := make([]byte, 4096)
	var acc []byte
	for len(acc) < maxHTMLBytes {
		n, err := resp.Body.Read(buf)
		if n > 0 {
			rem := maxHTMLBytes - len(acc)
			if n > rem {
				n = rem
			}
			acc = append(acc, buf[:n]...)
			s := string(acc)
			if len(acc) >= maxHTMLBytes || headEndRe.MatchString(s) || bodyStartRe.MatchString(s) {
				break
			}
		}
		if err != nil {
			break
		}
	}
	return string(acc)
}

func mergeCandidates(primary, fallback []string) []string {
	merged := make([]string, 0, maxCandidates)
	seen := make(map[string]bool)
	for _, list := range [][]string{primary, fallback} {
		for _, item := range list {
			if item == "" || seen[item] {
				continue
			}
			seen[item] = true
			merged = append(merged, item)
			if len(merged) >= maxCandidates {
				return merged
			}
		}
	}
	return merged
}

type cacheEntry struct {
	key       string
	expiresAt time.Time
	result    ResolutionResult
}

type Service struct {
	mu      sync.Mutex
	cache   map[string]*list.Element
	order   *list.List
	client  *http.Client
	timeout time.Duration
}

func NewService() *Service {
	dialer := &net.Dialer{Timeout: defaultTimeout}
	transport := &http.Transport{
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, _, err := net.SplitHostPort(addr)
			if err == nil && IsBlockedHostname(host) {
				return nil, ErrBlockedTarget
			}
			return dialer.DialContext(ctx, network, addr)
		},
	}
	return &Service{
		cache: make(map[string]*list.Element),
		order: list.New(),
		client: &http.Client{
			Transport: transport,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		timeout: defaultTimeout,
	}
}

func (s *Service) ClearCache() {
	s.mu.Lock()
	s.cache = make(map[string]*list.Element)
	s.order.Init()
	s.mu.Unlock()
}

func (s *Service) getCached(key string, now time.Time) (ResolutionResult, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if el, ok := s.cache[key]; ok {
		ent := el.Value.(*cacheEntry)
		if now.Before(ent.expiresAt) {
			s.order.MoveToFront(el)
			return ent.result, true
		}
		s.order.Remove(el)
		delete(s.cache, key)
	}
	return ResolutionResult{}, false
}

func (s *Service) setCached(key string, res ResolutionResult, now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ttl := faviconFallbackTTL
	if res.Source == "html" {
		ttl = faviconHTMLTTL
	}
	if el, ok := s.cache[key]; ok {
		ent := el.Value.(*cacheEntry)
		ent.result = res
		ent.expiresAt = now.Add(ttl)
		s.order.MoveToFront(el)
		return
	}
	if s.order.Len() >= faviconCacheMaxEntry {
		back := s.order.Back()
		if back != nil {
			s.order.Remove(back)
			delete(s.cache, back.Value.(*cacheEntry).key)
		}
	}
	el := s.order.PushFront(&cacheEntry{
		key:       key,
		expiresAt: now.Add(ttl),
		result:    res,
	})
	s.cache[key] = el
}

func (s *Service) Resolve(ctx context.Context, rawURL string, bypassCache bool) (ResolutionResult, error) {
	initialParsed, err := ValidateTargetURL(rawURL, "")
	if err != nil {
		return ResolutionResult{}, err
	}
	initialURL := initialParsed.String()
	now := time.Now()

	if !bypassCache {
		if cached, hit := s.getCached(initialURL, now); hit {
			return cached, nil
		}
	}

	reqCtx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()

	currentURL := initialURL
	var finalResp *http.Response

	for hop := 0; hop <= maxRedirects; hop++ {
		req, rErr := http.NewRequestWithContext(reqCtx, http.MethodGet, currentURL, nil)
		if rErr != nil {
			break
		}
		req.Header.Set("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1")
		req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; app-hub-favicon/1.0)")

		resp, doErr := s.client.Do(req)
		if doErr != nil {
			if errors.Is(doErr, ErrBlockedTarget) {
				return ResolutionResult{}, ErrBlockedTarget
			}
			finalResp = nil
			break
		}

		if resp.StatusCode >= 300 && resp.StatusCode < 400 {
			loc := resp.Header.Get("Location")
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
			_ = resp.Body.Close()
			if loc == "" || hop == maxRedirects {
				finalResp = nil
				break
			}
			nextParsed, vErr := ValidateTargetURL(loc, currentURL)
			if vErr != nil {
				return ResolutionResult{}, vErr
			}
			currentURL = nextParsed.String()
			continue
		}

		finalResp = resp
		break
	}

	if finalResp != nil {
		defer finalResp.Body.Close()
		if finalResp.Request != nil && finalResp.Request.URL != nil {
			if uErrParsed, vErr := ValidateTargetURL(finalResp.Request.URL.String(), ""); vErr != nil {
				return ResolutionResult{}, vErr
			} else {
				currentURL = uErrParsed.String()
			}
		}
		if finalResp.StatusCode >= 200 && finalResp.StatusCode < 300 {
			rawHTML := readHeadHTMLBounded(finalResp)
			var extracted []string
			if rawHTML != "" {
				extracted = ExtractCandidatesFromHTML(rawHTML, currentURL)
			}
			fallback := BuildStandardCandidates(currentURL)
			icons := mergeCandidates(extracted, fallback)
			source := "fallback"
			if len(extracted) > 0 {
				source = "html"
			}
			res := ResolutionResult{
				TargetURL: currentURL,
				Icons:     icons,
				Source:    source,
			}
			if !bypassCache {
				s.setCached(initialURL, res, time.Now())
			}
			return res, nil
		}
	}

	fallbackRes := ResolutionResult{
		TargetURL: currentURL,
		Icons:     BuildStandardCandidates(currentURL),
		Source:    "fallback",
	}
	if !bypassCache {
		s.setCached(initialURL, fallbackRes, time.Now())
	}
	return fallbackRes, nil
}
