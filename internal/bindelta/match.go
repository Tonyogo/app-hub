package bindelta

import (
	"encoding/binary"
	"math"
	"math/bits"
	"runtime"
	"slices"
	"sync"
)

// matchRecord describes a contiguous span of the new binary:
// first addLen bytes are reconstructed by adding diff bytes to oldData[oldPos:],
// followed by extraLen literal bytes copied from the extra stream.
type matchRecord struct {
	newPos, oldPos, addLen, extraLen int
}

// Estimated patch byte costs (in 1/64 byte units) used by the greedy/DP segment matcher.
const (
	costSwitch  = 448 // switching to another old offset adds a control record
	costSame    = 1   // byte equals old byte
	costRepeat  = 24  // diff byte matches diff 4, 8, or 12 bytes earlier
	costChanged = 90  // other diff byte
	costLiteral = 44  // literal byte in extra stream
)

const (
	// chunkSize is the fixed per-chunk byte span for parallel matching (multiple of 4),
	// ensuring deterministic output independent of CPU core count.
	chunkSize = 2 << 20
	// maxCandidates caps active offset candidates tracked simultaneously.
	maxCandidates = 32
	// matchDepth caps hash chain traversal per lookup.
	matchDepth = 64
	// literal marks a literal-only segment offset.
	literal = math.MinInt
)

// tableStrides defines address-table entry strides for detecting shifted pointer tables.
var tableStrides = [...]int{8, 12, 4}

type matchIndex struct {
	data []byte
	step int
	head []int32
	prev []int32
}

func newMatchIndex(data []byte, step int) *matchIndex {
	index := &matchIndex{
		data: data,
		step: step,
		head: make([]int32, 1<<24),
		prev: make([]int32, len(data)/step+1),
	}
	for i := 0; i+8 <= len(data); i += step {
		if step > 1 && (binary.LittleEndian.Uint32(data[i:]) == 0 || binary.LittleEndian.Uint32(data[i+4:]) == 0) {
			continue
		}
		slot := &index.head[hash8(data[i:])]
		index.prev[i/step] = *slot
		*slot = int32(i/step + 1)
	}
	return index
}

func hash8(b []byte) uint32 {
	return uint32(binary.LittleEndian.Uint64(b) * 0x9E3779B97F4A7C15 >> 40)
}

func (x *matchIndex) longest(target []byte) (length, pos int) {
	if len(target) < 8 {
		return 0, 0
	}
	next := x.head[hash8(target)]
	for range matchDepth {
		if next == 0 || length == len(target) {
			break
		}
		at := int(next-1) * x.step
		if length == 0 || (at+length < len(x.data) && x.data[at+length] == target[length]) {
			if n := commonPrefix(x.data[at:], target); n > length {
				length, pos = n, at
			}
		}
		next = x.prev[next-1]
	}
	if length < 8 {
		return 0, 0
	}
	return length, pos
}

func commonPrefix(a, b []byte) int {
	n := min(len(a), len(b))
	i := 0
	for ; i+8 <= n; i += 8 {
		if x := binary.LittleEndian.Uint64(a[i:]) ^ binary.LittleEndian.Uint64(b[i:]); x != 0 {
			return i + bits.TrailingZeros64(x)/8
		}
	}
	for i < n && a[i] == b[i] {
		i++
	}
	return i
}

func entryDeltas(data []byte, stride int) []byte {
	out := make([]byte, len(data))
	for i := 0; i+stride+4 <= len(data); i += 4 {
		binary.LittleEndian.PutUint32(out[i:], binary.LittleEndian.Uint32(data[i+stride:])-binary.LittleEndian.Uint32(data[i:]))
	}
	return out
}

type newImage struct {
	data   []byte
	tables [len(tableStrides)][]byte
}

func newNewImage(data []byte) *newImage {
	image := &newImage{data: data}
	for i, stride := range tableStrides {
		image.tables[i] = entryDeltas(data, stride)
	}
	return image
}

type matcher struct {
	oldData []byte
	image   *newImage
	exact   *matchIndex
	tables  [len(tableStrides)]*matchIndex
}

type segment struct {
	start, offset int
	prev          *segment
}

func matchRecords(oldData []byte, image *newImage) []matchRecord {
	if len(image.data) == 0 {
		return nil
	}
	m := &matcher{oldData: oldData, image: image}
	var idxWG sync.WaitGroup
	idxWG.Add(1 + len(tableStrides))
	go func() {
		defer idxWG.Done()
		m.exact = newMatchIndex(oldData, 1)
	}()
	for i, stride := range tableStrides {
		go func(idx, s int) {
			defer idxWG.Done()
			m.tables[idx] = newMatchIndex(entryDeltas(oldData, s), 4)
		}(i, stride)
	}
	idxWG.Wait()

	numChunks := (len(image.data) + chunkSize - 1) / chunkSize
	chunks := make([][]segment, numChunks)
	workers := runtime.GOMAXPROCS(0)
	if workers < 1 {
		workers = 1
	}
	sem := make(chan struct{}, workers)
	var chunkWG sync.WaitGroup
	for i := range numChunks {
		chunkWG.Add(1)
		go func(idx int) {
			defer chunkWG.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			start := idx * chunkSize
			end := min((idx+1)*chunkSize, len(image.data))
			chunks[idx] = m.matchChunk(start, end)
		}(i)
	}
	chunkWG.Wait()

	segments := slices.CompactFunc(slices.Concat(chunks...), func(a, b segment) bool {
		return a.offset == b.offset
	})
	m.moveBoundaries(segments)
	return m.records(segments)
}

type candidate struct {
	segment
	cost   int32
	usedAt int
	diffs  [3]uint32
	saved  *segment
}

func (c *candidate) save() *segment {
	if c.saved == nil {
		c.saved = &segment{c.start, c.offset, c.prev}
	}
	return c.saved
}

func (c *candidate) restart(at int, best *candidate) {
	c.start, c.prev, c.saved = at, best.save(), nil
	c.cost = best.cost
	if c.offset != literal {
		c.cost += costSwitch
	}
}

func (m *matcher) matchChunk(start, end int) []segment {
	newData := m.image.data
	candidates := make([]candidate, 1, maxCandidates)
	candidates[0].segment = segment{start: start, offset: literal}
	best := &candidates[0]
	add := func(offset, at int) {
		oldest := -1
		for i := range candidates {
			c := &candidates[i]
			if c.offset == offset {
				c.usedAt = at
				return
			}
			if i > 0 && c != best && (oldest < 0 || c.usedAt < candidates[oldest].usedAt) {
				oldest = i
			}
		}
		c := candidate{segment: segment{offset: offset}, usedAt: at}
		c.restart(at, best)
		if len(candidates) < maxCandidates {
			candidates = append(candidates, c)
		} else {
			candidates[oldest] = c
		}
	}
	searchFrom := start
	for at := start; at+4 <= end; at += 4 {
		if best.offset != literal {
			if pos := at + best.offset; pos >= 0 && pos < len(m.oldData) {
				if same := commonPrefix(m.oldData[pos:], newData[at:end]) &^ 3; same >= 32 {
					at += same
					best.usedAt, best.diffs = at, [3]uint32{}
					for i := range candidates {
						if c := &candidates[i]; c != best {
							c.restart(at, best)
							c.diffs = [3]uint32{}
						}
					}
					if at+4 > end {
						break
					}
				}
			}
		}
		for i := max(at, searchFrom); i < at+4; i++ {
			if length, pos := m.exact.longest(newData[i:end]); length > 0 {
				add(pos-i, at)
				if length > 16 {
					searchFrom = i + length - 8
					break
				}
			}
		}
		for i, table := range m.tables {
			if length, pos := table.longest(m.image.tables[i][at:min(end, at+256)]); length > 0 {
				add(pos-at, at)
			}
		}
		word := binary.LittleEndian.Uint32(newData[at:])
		best = &candidates[0]
		for i := range candidates {
			c := &candidates[i]
			c.cost += m.stepCost(c, word, at)
			if c.cost < best.cost {
				best = c
			}
		}
		best.usedAt = at
		for i := range candidates {
			c := &candidates[i]
			if c != best && (c.cost > best.cost+costSwitch || c.offset == literal) {
				c.restart(at+4, best)
			}
		}
		lowest := best.cost
		for i := range candidates {
			candidates[i].cost -= lowest
		}
	}
	var path []segment
	for s := &best.segment; s != nil; s = s.prev {
		if len(path) == 0 || s.start < path[len(path)-1].start {
			path = append(path, *s)
		}
	}
	slices.Reverse(path)
	return path
}

func (m *matcher) stepCost(c *candidate, word uint32, at int) int32 {
	if c.offset == literal {
		return 4 * costLiteral
	}
	pos := at + c.offset
	if pos < 0 || pos+4 > len(m.oldData) {
		return 4 * costSwitch
	}
	diff := subBytes(word, binary.LittleEndian.Uint32(m.oldData[pos:]))
	cost := int32(4 * costSame)
	if diff != 0 {
		same := zeroBytes(diff)
		repeat := (zeroBytes(diff^c.diffs[0]) | zeroBytes(diff^c.diffs[1]) | zeroBytes(diff^c.diffs[2])) &^ same
		s, r := bits.OnesCount32(same), bits.OnesCount32(repeat)
		cost = int32(s*costSame + r*costRepeat + (4-s-r)*costChanged)
	}
	c.diffs = [3]uint32{diff, c.diffs[0], c.diffs[1]}
	return cost
}

func subBytes(a, b uint32) uint32 {
	return ((a | 0x80808080) - (b &^ 0x80808080)) ^ ((a ^ ^b) & 0x80808080)
}

func zeroBytes(x uint32) uint32 {
	return ^((x&0x7F7F7F7F + 0x7F7F7F7F) | x | 0x7F7F7F7F)
}

func (m *matcher) moveBoundaries(segments []segment) {
	cost := func(offset, i int) int {
		switch pos := i + offset; {
		case offset == literal:
			return costLiteral
		case pos < 0 || pos >= len(m.oldData):
			return costSwitch
		case m.oldData[pos] == m.image.data[i]:
			return costSame
		}
		return costChanged
	}
	for k := 1; k < len(segments); k++ {
		left, right := &segments[k-1], &segments[k]
		from, to := max(left.start, right.start-12), min(len(m.image.data), right.start+12)
		if k+1 < len(segments) {
			to = min(to, segments[k+1].start)
		}
		best, sum, lowest := from, 0, 0
		for i := from; i < to; i++ {
			sum += cost(left.offset, i) - cost(right.offset, i)
			if sum < lowest {
				best, lowest = i+1, sum
			}
		}
		right.start = best
	}
}

func (m *matcher) records(segments []segment) []matchRecord {
	records := []matchRecord{{}}
	for i, s := range segments {
		end := len(m.image.data)
		if i+1 < len(segments) {
			end = segments[i+1].start
		}
		if end <= s.start {
			continue
		}
		if s.offset == literal {
			records[len(records)-1].extraLen += end - s.start
			continue
		}
		newStart := s.start
		oldPos := newStart + s.offset
		if oldPos < 0 {
			skip := min(-oldPos, end-newStart)
			records[len(records)-1].extraLen += skip
			newStart += skip
			oldPos += skip
		}
		if newStart >= end {
			continue
		}
		if oldPos >= len(m.oldData) {
			records[len(records)-1].extraLen += end - newStart
			continue
		}
		add := min(end-newStart, len(m.oldData)-oldPos)
		records = append(records, matchRecord{
			newPos:   newStart,
			oldPos:   oldPos,
			addLen:   add,
			extraLen: end - newStart - add,
		})
	}
	return records
}
