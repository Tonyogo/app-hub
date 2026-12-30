package updater

import (
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
)

// resolveProxy checks HTTP(S)_PROXY / ALL_PROXY environment variables first,
// then falls back to OS-configured proxy settings for target.Scheme.
func resolveProxy(target *url.URL) (*url.URL, error) {
	if target != nil {
		if proxy, err := http.ProxyFromEnvironment(&http.Request{URL: target}); err != nil {
			return nil, fmt.Errorf("resolve environment proxy: %w", redactURLError(err))
		} else if proxy != nil && proxy.String() != "" {
			return proxy, nil
		}
	}

	scheme := "https"
	if target != nil && target.Scheme != "" {
		scheme = target.Scheme
	}

	raw := strings.TrimSpace(osProxy(scheme))
	if raw == "" {
		return nil, nil
	}

	parsed, err := url.Parse(raw)
	if err != nil {
		return nil, fmt.Errorf("parse OS proxy %q: %w", redactProxyString(raw), redactURLError(err))
	}
	return parsed, nil
}

// scutilProxyURL parses `scutil --proxy` output and returns the enabled proxy URL for scheme.
func scutilProxyURL(output, scheme string) string {
	values := make(map[string]string)
	for _, line := range strings.Split(output, "\n") {
		if name, value, ok := strings.Cut(line, " : "); ok {
			values[strings.TrimSpace(name)] = strings.TrimSpace(value)
		}
	}

	order := []struct {
		key       string
		urlScheme string
	}{
		{"HTTPS", "http"},
		{"HTTP", "http"},
		{"SOCKS", "socks5"},
	}
	if strings.EqualFold(scheme, "http") {
		order = []struct {
			key       string
			urlScheme string
		}{
			{"HTTP", "http"},
			{"HTTPS", "http"},
			{"SOCKS", "socks5"},
		}
	}

	for _, item := range order {
		host := values[item.key+"Proxy"]
		port := values[item.key+"Port"]
		if values[item.key+"Enable"] == "1" && host != "" && port != "" {
			return item.urlScheme + "://" + net.JoinHostPort(host, port)
		}
	}
	return ""
}

// windowsProxyURL parses Windows Internet Settings ProxyEnable/ProxyServer into a proxy URL for scheme.
func windowsProxyURL(proxyEnable uint64, proxyServer, scheme string) string {
	if proxyEnable == 0 {
		return ""
	}
	server := strings.TrimSpace(proxyServer)
	if server == "" {
		return ""
	}
	if !strings.Contains(server, "=") {
		if strings.Contains(server, "://") {
			return server
		}
		return "http://" + server
	}

	entries := make(map[string]string)
	for _, item := range strings.Split(server, ";") {
		if name, address, ok := strings.Cut(strings.TrimSpace(item), "="); ok {
			entries[strings.ToLower(strings.TrimSpace(name))] = strings.TrimSpace(address)
		}
	}

	order := []string{"https", "http"}
	if strings.EqualFold(scheme, "http") {
		order = []string{"http", "https"}
	}
	for _, name := range order {
		if address := entries[name]; address != "" {
			if strings.Contains(address, "://") {
				return address
			}
			return "http://" + address
		}
	}
	if address := entries["socks"]; address != "" {
		if strings.Contains(address, "://") {
			return address
		}
		return "socks5://" + address
	}
	return ""
}

// redactProxyString always redacts embedded credentials from a proxy URL string before logging.
func redactProxyString(raw string) string {
	parsed, err := url.Parse(raw)
	if err == nil {
		return parsed.Redacted()
	}
	if atIdx := strings.LastIndex(raw, "@"); atIdx != -1 {
		if schemeIdx := strings.Index(raw, "://"); schemeIdx != -1 && schemeIdx+3 < atIdx {
			return raw[:schemeIdx+3] + "xxxxx@" + raw[atIdx+1:]
		}
		return "xxxxx@" + raw[atIdx+1:]
	}
	return raw
}

func redactURLError(err error) error {
	if err == nil {
		return nil
	}
	var urlErr *url.Error
	if errors.As(err, &urlErr) {
		copied := *urlErr
		copied.URL = redactProxyString(urlErr.URL)
		return &copied
	}
	return err
}
