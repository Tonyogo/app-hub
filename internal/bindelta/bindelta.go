// Package bindelta implements creation and application of AISBSD01 binary delta patches.
package bindelta

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"sync"

	"github.com/klauspost/compress/zstd"
)

const (
	// Magic identifies AISBSD01 zstd-compressed three-stream (ctrl/diff/extra) binary delta patches.
	Magic = "AISBSD01"
	// HeaderSize is the fixed 40-byte header size: 8-byte Magic + 4 little-endian uint64 lengths.
	HeaderSize = 40
	// MaxNewSize caps reconstructed binary size at 256 MiB to guard against memory exhaustion.
	MaxNewSize = 256 << 20
)

// Apply reconstructs the target binary by applying an AISBSD01 delta patch onto oldData.
func Apply(oldData, patch []byte) ([]byte, error) {
	if len(patch) < HeaderSize || string(patch[:8]) != Magic {
		return nil, errors.New("invalid delta patch header")
	}

	newSize := binary.LittleEndian.Uint64(patch[8:16])
	ctrlLen := binary.LittleEndian.Uint64(patch[16:24])
	diffLen := binary.LittleEndian.Uint64(patch[24:32])
	extraLen := binary.LittleEndian.Uint64(patch[32:40])

	if newSize > MaxNewSize {
		return nil, fmt.Errorf("delta target size %d exceeds maximum allowed %d bytes", newSize, MaxNewSize)
	}

	rem := uint64(len(patch)) - HeaderSize
	if ctrlLen > rem {
		return nil, errors.New("delta patch truncated: ctrl stream exceeds patch size")
	}
	rem -= ctrlLen
	if diffLen > rem {
		return nil, errors.New("delta patch truncated: diff stream exceeds patch size")
	}
	rem -= diffLen
	if extraLen != rem {
		return nil, errors.New("delta patch size mismatch: extra stream length does not match patch size")
	}

	off := HeaderSize
	ctrlComp := patch[off : off+int(ctrlLen)]
	off += int(ctrlLen)
	diffComp := patch[off : off+int(diffLen)]
	off += int(diffLen)
	extraComp := patch[off : off+int(extraLen)]

	ctrlMax := int64(MaxNewSize) + 4096
	if newSize <= (uint64(MaxNewSize) / 24) {
		if candidateCap := int64(newSize)*24 + 4096; candidateCap < ctrlMax {
			ctrlMax = candidateCap
		}
	}

	ctrl, err := decompressZstd(ctrlComp, ctrlMax)
	if err != nil {
		return nil, fmt.Errorf("decompress delta ctrl stream: %w", err)
	}
	diff, err := decompressZstd(diffComp, int64(newSize))
	if err != nil {
		return nil, fmt.Errorf("decompress delta diff stream: %w", err)
	}
	extra, err := decompressZstd(extraComp, int64(newSize))
	if err != nil {
		return nil, fmt.Errorf("decompress delta extra stream: %w", err)
	}

	if len(ctrl)%24 != 0 {
		return nil, errors.New("invalid delta ctrl stream length")
	}

	out := make([]byte, int(newSize))
	oldPos := int64(0)
	newPos, diffPos, extraPos := 0, 0, 0

	for cursor := 0; cursor < len(ctrl); cursor += 24 {
		addLen64 := int64(binary.LittleEndian.Uint64(ctrl[cursor : cursor+8]))
		extraLen64 := int64(binary.LittleEndian.Uint64(ctrl[cursor+8 : cursor+16]))
		seek := int64(binary.LittleEndian.Uint64(ctrl[cursor+16 : cursor+24]))

		if addLen64 < 0 || extraLen64 < 0 {
			return nil, errors.New("delta ctrl record contains negative length")
		}
		if addLen64 > int64(len(diff)-diffPos) {
			return nil, errors.New("delta ctrl record exceeds diff stream bounds")
		}
		if extraLen64 > int64(len(extra)-extraPos) {
			return nil, errors.New("delta ctrl record exceeds extra stream bounds")
		}
		if addLen64 > int64(len(out)-newPos) || extraLen64 > int64(len(out)-newPos)-addLen64 {
			return nil, errors.New("delta ctrl record exceeds target size bounds")
		}

		addLen := int(addLen64)
		copyLen := int(extraLen64)

		if addLen > 0 {
			if oldPos < 0 || oldPos > int64(len(oldData)) || int64(addLen) > int64(len(oldData))-oldPos {
				return nil, errors.New("delta patch old data read out of bounds")
			}
			baseStart := int(oldPos)
			for i := 0; i < addLen; i++ {
				out[newPos+i] = oldData[baseStart+i] + diff[diffPos+i]
			}
			oldPos += int64(addLen)
			newPos += addLen
			diffPos += addLen
		}

		if copyLen > 0 {
			copy(out[newPos:newPos+copyLen], extra[extraPos:extraPos+copyLen])
			newPos += copyLen
			extraPos += copyLen
		}

		if (seek > 0 && oldPos > math.MaxInt64-seek) || (seek < 0 && oldPos < math.MinInt64-seek) {
			return nil, errors.New("delta patch old position overflow")
		}
		oldPos += seek
	}

	if newPos != len(out) || diffPos != len(diff) || extraPos != len(extra) {
		return nil, errors.New("delta patch did not cleanly consume streams and target size")
	}
	return out, nil
}

func decompressZstd(src []byte, maxBytes int64) ([]byte, error) {
	if len(src) == 0 {
		return nil, nil
	}
	dec, err := zstd.NewReader(
		bytes.NewReader(src),
		zstd.WithDecoderConcurrency(1),
		zstd.WithDecoderMaxMemory(uint64(MaxNewSize)+64<<20),
	)
	if err != nil {
		return nil, err
	}
	defer dec.Close()

	data, err := io.ReadAll(io.LimitReader(dec, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > maxBytes {
		return nil, fmt.Errorf("decompressed stream exceeds maximum allowed %d bytes", maxBytes)
	}
	return data, nil
}

// Create generates an AISBSD01 binary delta patch transforming oldData into newData.
func Create(oldData, newData []byte) ([]byte, error) {
	if len(newData) > MaxNewSize {
		return nil, fmt.Errorf("new binary size %d exceeds maximum allowed %d bytes", len(newData), MaxNewSize)
	}

	records := matchRecords(oldData, newNewImage(newData))
	var ctrl, diff, extra []byte
	for i, r := range records {
		next := r.oldPos + r.addLen
		if i+1 < len(records) {
			next = records[i+1].oldPos
		}
		ctrl = binary.LittleEndian.AppendUint64(ctrl, uint64(r.addLen))
		ctrl = binary.LittleEndian.AppendUint64(ctrl, uint64(r.extraLen))
		ctrl = binary.LittleEndian.AppendUint64(ctrl, uint64(int64(next)-int64(r.oldPos)-int64(r.addLen)))
		for j := 0; j < r.addLen; j++ {
			diff = append(diff, newData[r.newPos+j]-oldData[r.oldPos+j])
		}
		extra = append(extra, newData[r.newPos+r.addLen:r.newPos+r.addLen+r.extraLen]...)
	}

	rawStreams := [3][]byte{ctrl, diff, extra}
	var compressed [3][]byte
	var errs [3]error

	var wg sync.WaitGroup
	wg.Add(3)
	for i := range 3 {
		go func(idx int) {
			defer wg.Done()
			enc, err := zstd.NewWriter(
				nil,
				zstd.WithEncoderLevel(zstd.SpeedBestCompression),
				zstd.WithZeroFrames(true),
			)
			if err != nil {
				errs[idx] = err
				return
			}
			defer enc.Close()
			compressed[idx] = enc.EncodeAll(rawStreams[idx], nil)
		}(i)
	}
	wg.Wait()

	for _, err := range errs {
		if err != nil {
			return nil, fmt.Errorf("compress delta stream: %w", err)
		}
	}

	totalLen := HeaderSize + len(compressed[0]) + len(compressed[1]) + len(compressed[2])
	out := make([]byte, 0, totalLen)
	out = append(out, Magic...)
	out = binary.LittleEndian.AppendUint64(out, uint64(len(newData)))
	out = binary.LittleEndian.AppendUint64(out, uint64(len(compressed[0])))
	out = binary.LittleEndian.AppendUint64(out, uint64(len(compressed[1])))
	out = binary.LittleEndian.AppendUint64(out, uint64(len(compressed[2])))
	out = append(out, compressed[0]...)
	out = append(out, compressed[1]...)
	out = append(out, compressed[2]...)
	return out, nil
}
