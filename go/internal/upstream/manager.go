package upstream

import (
	"fmt"
	"math/rand"
	"strings"
	"sync"
	"time"

	"github.com/Tonyogo/app-hub/go/internal/types"
)

const circuitCooldown = 180 * time.Second

type weightedSchedulerState struct {
	currentWeights    map[int]int
	lastSelectedIndex *int
	rotationOffset    int
}

type circuitEntry struct {
	consecutiveFailures int
	isolatedUntil       int64
	isHalfOpen          bool
	lastFailureTime     *int64
	lastFailureReason   any
}

type Manager struct {
	mu                 sync.Mutex
	poolStates         map[string]*weightedSchedulerState
	circuitMap         map[int]*circuitEntry
	keyCounters        map[int]int
	randomizeColdStart bool
	nowFn              func() time.Time
}

func NewManager(randomizeColdStart bool) *Manager {
	return &Manager{
		poolStates:         make(map[string]*weightedSchedulerState),
		circuitMap:         make(map[int]*circuitEntry),
		keyCounters:        make(map[int]int),
		randomizeColdStart: randomizeColdStart,
		nowFn:              time.Now,
	}
}

func (m *Manager) Reset(randomizeColdStart bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.poolStates = make(map[string]*weightedSchedulerState)
	m.circuitMap = make(map[int]*circuitEntry)
	m.keyCounters = make(map[int]int)
	m.randomizeColdStart = randomizeColdStart
}

func (m *Manager) IsNodeIsolated(servers []types.UpstreamServerConfig, serverIndex int) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.isNodeIsolatedLocked(servers, serverIndex, m.nowFn().UnixMilli())
}

func (m *Manager) isNodeIsolatedLocked(servers []types.UpstreamServerConfig, serverIndex int, nowMs int64) bool {
	if serverIndex < 0 || serverIndex >= len(servers) {
		return false
	}
	existing := m.circuitMap[serverIndex]
	if existing == nil {
		return false
	}
	if existing.isolatedUntil > 0 {
		if existing.isolatedUntil > nowMs {
			return true
		}
		// Cooldown expired: transition to HALF-OPEN probe
		existing.isolatedUntil = 0
		existing.isHalfOpen = true
		return false
	}
	return false
}

func (m *Manager) RecordRequestResult(servers []types.UpstreamServerConfig, serverIndex int, success bool, errReason any) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if serverIndex < 0 || serverIndex >= len(servers) {
		return
	}
	existing := m.circuitMap[serverIndex]
	if existing == nil {
		existing = &circuitEntry{}
		m.circuitMap[serverIndex] = existing
	}

	nowMs := m.nowFn().UnixMilli()

	if existing.isHalfOpen {
		existing.isHalfOpen = false
		if success {
			existing.consecutiveFailures = 0
			existing.isolatedUntil = 0
		} else {
			existing.isolatedUntil = nowMs + circuitCooldown.Milliseconds()
			t := nowMs
			existing.lastFailureTime = &t
			if errReason != nil {
				existing.lastFailureReason = errReason
			} else {
				existing.lastFailureReason = "Probe request failed"
			}
		}
		return
	}

	if success {
		existing.consecutiveFailures = 0
		existing.isolatedUntil = 0
		return
	}

	existing.consecutiveFailures++
	t := nowMs
	existing.lastFailureTime = &t
	if errReason != nil {
		existing.lastFailureReason = errReason
	} else {
		existing.lastFailureReason = "Upstream request failed"
	}

	if existing.consecutiveFailures >= 3 {
		existing.isolatedUntil = nowMs + circuitCooldown.Milliseconds()
	}
}

func (m *Manager) PickAPIKey(server *types.UpstreamServerConfig, serverIndex int, fallbackClientKey string) string {
	m.mu.Lock()
	defer m.mu.Unlock()

	if server != nil && len(server.APIKeys) > 0 {
		n := len(server.APIKeys)
		counter, ok := m.keyCounters[serverIndex]
		if !ok {
			if m.randomizeColdStart {
				counter = rand.Intn(n)
			} else {
				counter = 0
			}
		}
		key := server.APIKeys[counter%n]
		m.keyCounters[serverIndex] = (counter + 1) % n
		return key
	}
	return fallbackClientKey
}

func (m *Manager) GetUpstreamServerStatusList(servers []types.UpstreamServerConfig) []types.UpstreamServerStatus {
	m.mu.Lock()
	defer m.mu.Unlock()

	nowMs := m.nowFn().UnixMilli()
	out := make([]types.UpstreamServerStatus, 0, len(servers))
	for idx, server := range servers {
		entry := m.circuitMap[idx]
		consecutiveFailures := 0
		isIsolated := false
		var lastFailureTime *int64
		var lastFailureReason any

		if entry != nil {
			if entry.isolatedUntil > 0 && entry.isolatedUntil <= nowMs {
				entry.isolatedUntil = 0
				entry.isHalfOpen = true
			}
			consecutiveFailures = entry.consecutiveFailures
			isIsolated = entry.isolatedUntil > 0 && entry.isolatedUntil > nowMs
			if entry.lastFailureTime != nil {
				t := *entry.lastFailureTime
				lastFailureTime = &t
			}
			lastFailureReason = entry.lastFailureReason
		}

		w := server.Weight
		if w <= 0 {
			w = 1
		}
		typ := server.Type
		if typ != types.UpstreamTypeProxy {
			typ = types.UpstreamTypeDirect
		}

		out = append(out, types.UpstreamServerStatus{
			Index:               idx,
			URL:                 server.URL,
			Name:                server.Name,
			Weight:              w,
			Enabled:             server.Enabled,
			Type:                typ,
			APIKeysCount:        len(server.APIKeys),
			IsIsolated:          isIsolated,
			ConsecutiveFailures: consecutiveFailures,
			LastFailureTime:     lastFailureTime,
			LastFailureReason:   lastFailureReason,
		})
	}
	return out
}

func (m *Manager) getOrCreatePoolStateLocked(poolKey string, candidateCount int) *weightedSchedulerState {
	state := m.poolStates[poolKey]
	if state == nil {
		offset := 0
		if m.randomizeColdStart && candidateCount > 1 {
			offset = rand.Intn(candidateCount)
		}
		state = &weightedSchedulerState{
			currentWeights: make(map[int]int),
			rotationOffset: offset,
		}
		m.poolStates[poolKey] = state
	}
	return state
}

func (m *Manager) GetUpstreamServer(servers []types.UpstreamServerConfig, explicitIndex *int) types.UpstreamServerSelection {
	m.mu.Lock()
	defer m.mu.Unlock()

	if len(servers) == 0 {
		fallback := types.UpstreamServerConfig{
			URL:     "https://generativelanguage.googleapis.com",
			Weight:  1,
			Enabled: true,
			Type:    types.UpstreamTypeDirect,
		}
		return types.UpstreamServerSelection{
			Server:      fallback,
			ServerIndex: 0,
			Strategy:    "direct",
		}
	}

	if explicitIndex != nil {
		idx := *explicitIndex
		if idx < 0 {
			idx = -idx
		}
		idx = idx % len(servers)
		return types.UpstreamServerSelection{
			Server:      servers[idx],
			ServerIndex: idx,
			Strategy:    "explicit",
		}
	}

	type indexedServer struct {
		server      types.UpstreamServerConfig
		serverIndex int
	}

	var pool []indexedServer
	for idx, s := range servers {
		if s.Enabled {
			pool = append(pool, indexedServer{server: s, serverIndex: idx})
		}
	}
	if len(pool) == 0 {
		for idx, s := range servers {
			pool = append(pool, indexedServer{server: s, serverIndex: idx})
		}
	}

	nowMs := m.nowFn().UnixMilli()
	var candidates []indexedServer
	for _, item := range pool {
		if !m.isNodeIsolatedLocked(servers, item.serverIndex, nowMs) {
			candidates = append(candidates, item)
		}
	}
	if len(candidates) == 0 {
		candidates = pool
	}

	if len(candidates) == 1 {
		return types.UpstreamServerSelection{
			Server:      candidates[0].server,
			ServerIndex: candidates[0].serverIndex,
			Strategy:    "single",
		}
	}

	var keyParts []string
	totalWeight := 0
	for _, c := range candidates {
		w := c.server.Weight
		if w <= 0 {
			w = 1
		}
		totalWeight += w
		keyParts = append(keyParts, fmt.Sprintf("%d:%d", c.serverIndex, w))
	}
	poolKey := "pool:" + strings.Join(keyParts, ",")
	state := m.getOrCreatePoolStateLocked(poolKey, len(candidates))

	for _, c := range candidates {
		w := c.server.Weight
		if w <= 0 {
			w = 1
		}
		state.currentWeights[c.serverIndex] += w
	}

	startIndex := state.rotationOffset % len(candidates)
	bestCand := candidates[startIndex]
	maxWeight := state.currentWeights[bestCand.serverIndex]

	for i := 1; i < len(candidates); i++ {
		cand := candidates[(startIndex+i)%len(candidates)]
		cur := state.currentWeights[cand.serverIndex]
		if cur > maxWeight {
			bestCand = cand
			maxWeight = cur
		} else if cur == maxWeight {
			if state.lastSelectedIndex != nil &&
				bestCand.serverIndex == *state.lastSelectedIndex &&
				cand.serverIndex != *state.lastSelectedIndex {
				bestCand = cand
				maxWeight = cur
			}
		}
	}

	state.currentWeights[bestCand.serverIndex] = maxWeight - totalWeight
	selectedIdx := bestCand.serverIndex
	state.lastSelectedIndex = &selectedIdx

	return types.UpstreamServerSelection{
		Server:      bestCand.server,
		ServerIndex: bestCand.serverIndex,
		Strategy:    "swrr",
	}
}
