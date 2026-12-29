package upstream

import (
	"testing"
	"time"

	"github.com/Tonyogo/app-hub/go/internal/types"
)

func TestSWRRAndKeyRotation(t *testing.T) {
	mgr := NewManager(false)
	servers := []types.UpstreamServerConfig{
		{URL: "https://a.example.com", Weight: 3, Enabled: true, Type: types.UpstreamTypeDirect, APIKeys: []string{"k1", "k2"}},
		{URL: "https://b.example.com", Weight: 1, Enabled: true, Type: types.UpstreamTypeDirect},
	}

	counts := map[int]int{}
	for i := 0; i < 8; i++ {
		sel := mgr.GetUpstreamServer(servers, nil)
		counts[sel.ServerIndex]++
	}
	if counts[0] != 6 || counts[1] != 2 {
		t.Fatalf("expected 6:2 SWRR distribution, got %v", counts)
	}

	if k := mgr.PickAPIKey(&servers[0], 0, "fallback"); k != "k1" {
		t.Fatalf("expected k1, got %s", k)
	}
	if k := mgr.PickAPIKey(&servers[0], 0, "fallback"); k != "k2" {
		t.Fatalf("expected k2, got %s", k)
	}
	if k := mgr.PickAPIKey(&servers[1], 1, "fallback"); k != "fallback" {
		t.Fatalf("expected fallback, got %s", k)
	}
}

func TestCircuitBreaker3StrikesAndHalfOpen(t *testing.T) {
	mgr := NewManager(false)
	now := time.Unix(1700000000, 0)
	mgr.nowFn = func() time.Time { return now }

	servers := []types.UpstreamServerConfig{
		{URL: "https://a.example.com", Weight: 1, Enabled: true, Type: types.UpstreamTypeDirect},
		{URL: "https://b.example.com", Weight: 1, Enabled: true, Type: types.UpstreamTypeDirect},
	}

	mgr.RecordRequestResult(servers, 0, false, 502)
	mgr.RecordRequestResult(servers, 0, false, 502)
	if mgr.IsNodeIsolated(servers, 0) {
		t.Fatalf("node 0 should not be isolated after 2 failures")
	}

	mgr.RecordRequestResult(servers, 0, false, 503)
	if !mgr.IsNodeIsolated(servers, 0) {
		t.Fatalf("node 0 should be isolated after 3 failures")
	}

	// While isolated, traffic goes only to node 1
	for i := 0; i < 3; i++ {
		sel := mgr.GetUpstreamServer(servers, nil)
		if sel.ServerIndex != 1 {
			t.Fatalf("expected node 1 while node 0 isolated, got %d", sel.ServerIndex)
		}
	}

	// Advance past 180s cooldown -> HALF-OPEN
	now = now.Add(181 * time.Second)
	if mgr.IsNodeIsolated(servers, 0) {
		t.Fatalf("expected node 0 transitioned to half-open after cooldown")
	}

	// Half-open probe failure re-isolates immediately
	mgr.RecordRequestResult(servers, 0, false, 500)
	if !mgr.IsNodeIsolated(servers, 0) {
		t.Fatalf("expected node 0 re-isolated after half-open probe failure")
	}

	// Advance again and probe succeeds -> fully recovered
	now = now.Add(181 * time.Second)
	_ = mgr.IsNodeIsolated(servers, 0)
	mgr.RecordRequestResult(servers, 0, true, nil)
	statuses := mgr.GetUpstreamServerStatusList(servers)
	if statuses[0].IsIsolated || statuses[0].ConsecutiveFailures != 0 {
		t.Fatalf("expected node 0 recovered, got %+v", statuses[0])
	}
}
