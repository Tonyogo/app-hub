package bindelta

import (
	"bytes"
	"encoding/binary"
	"math"
	"testing"

	"github.com/klauspost/compress/zstd"
)

func compressRawZstd(t *testing.T, data []byte) []byte {
	t.Helper()
	enc, err := zstd.NewWriter(nil, zstd.WithZeroFrames(true))
	if err != nil {
		t.Fatalf("NewWriter: %v", err)
	}
	defer enc.Close()
	return enc.EncodeAll(data, nil)
}

func buildRawPatch(t *testing.T, newSize uint64, ctrlRaw, diffRaw, extraRaw []byte) []byte {
	t.Helper()
	ctrlComp := compressRawZstd(t, ctrlRaw)
	diffComp := compressRawZstd(t, diffRaw)
	extraComp := compressRawZstd(t, extraRaw)

	out := make([]byte, 0, HeaderSize+len(ctrlComp)+len(diffComp)+len(extraComp))
	out = append(out, Magic...)
	out = binary.LittleEndian.AppendUint64(out, newSize)
	out = binary.LittleEndian.AppendUint64(out, uint64(len(ctrlComp)))
	out = binary.LittleEndian.AppendUint64(out, uint64(len(diffComp)))
	out = binary.LittleEndian.AppendUint64(out, uint64(len(extraComp)))
	out = append(out, ctrlComp...)
	out = append(out, diffComp...)
	out = append(out, extraComp...)
	return out
}

func appendCtrlTriple(dst []byte, addLen, extraLen, seek int64) []byte {
	dst = binary.LittleEndian.AppendUint64(dst, uint64(addLen))
	dst = binary.LittleEndian.AppendUint64(dst, uint64(extraLen))
	dst = binary.LittleEndian.AppendUint64(dst, uint64(seek))
	return dst
}

func TestCreateApplyRoundTripSmall(t *testing.T) {
	oldData := bytes.Repeat([]byte("hello-bindelta-0123456789-"), 40)
	newData := make([]byte, len(oldData)+64)
	copy(newData, oldData[:200])
	copy(newData[200:], []byte("---INSERTED-SECTION---"))
	copy(newData[222:], oldData[200:])
	// Mutate a few bytes in the middle.
	newData[50] ^= 0x55
	newData[350] += 7

	patch, err := Create(oldData, newData)
	if err != nil {
		t.Fatalf("Create failed: %v", err)
	}
	rebuilt, err := Apply(oldData, patch)
	if err != nil {
		t.Fatalf("Apply failed: %v", err)
	}
	if !bytes.Equal(rebuilt, newData) {
		t.Fatalf("rebuilt mismatch: got %d bytes, want %d bytes", len(rebuilt), len(newData))
	}
}

func TestCreateApplyIdentical(t *testing.T) {
	data := make([]byte, 64*1024)
	for i := range data {
		data[i] = byte((i*31 + i/257) & 0xff)
	}
	patch, err := Create(data, data)
	if err != nil {
		t.Fatalf("Create failed: %v", err)
	}
	if len(patch) >= len(data)/10 {
		t.Fatalf("expected tiny patch for identical data, got %d bytes (vs %d)", len(patch), len(data))
	}
	rebuilt, err := Apply(data, patch)
	if err != nil {
		t.Fatalf("Apply failed: %v", err)
	}
	if !bytes.Equal(rebuilt, data) {
		t.Fatal("rebuilt identical data mismatch")
	}
}

func TestCreateApplyEdgeCases(t *testing.T) {
	cases := []struct {
		name    string
		oldData []byte
		newData []byte
	}{
		{name: "both_empty", oldData: nil, newData: nil},
		{name: "empty_old_pure_add", oldData: nil, newData: []byte("brand new executable payload")},
		{name: "nonempty_old_to_empty_new", oldData: []byte("old executable payload"), newData: nil},
		{name: "tiny_under_8_bytes", oldData: []byte{1, 2, 3}, newData: []byte{1, 9, 3, 4, 5}},
		{name: "small_old_larger_new", oldData: []byte("abcdef"), newData: bytes.Repeat([]byte("xyz"), 100)},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			patch, err := Create(tc.oldData, tc.newData)
			if err != nil {
				t.Fatalf("Create: %v", err)
			}
			rebuilt, err := Apply(tc.oldData, patch)
			if err != nil {
				t.Fatalf("Apply: %v", err)
			}
			if !bytes.Equal(rebuilt, tc.newData) {
				t.Fatalf("mismatch: got %x, want %x", rebuilt, tc.newData)
			}
		})
	}
}

func TestCreateApplyMultiChunkShiftedTables(t *testing.T) {
	// >= 2.5 MiB binary spanning multiple 2 MiB chunks, including shifted 4/8/12-byte pointer tables.
	const totalSize = (2 << 20) + (512 << 10)
	oldData := make([]byte, totalSize)
	for i := range oldData {
		oldData[i] = byte((i*131 + (i>>9)*17) & 0xff)
	}

	// Embed synthetic 8-byte stride and 12-byte stride address tables in oldData.
	for i := 0; i < 4096; i += 8 {
		binary.LittleEndian.PutUint32(oldData[1024+i:], uint32(0x400000+i*16))
		binary.LittleEndian.PutUint32(oldData[1024+i+4:], 1)
	}
	for i := 0; i < 3072; i += 12 {
		binary.LittleEndian.PutUint32(oldData[16384+i:], uint32(0x800000+i*24))
		binary.LittleEndian.PutUint32(oldData[16384+i+4:], uint32(0x100+i))
		binary.LittleEndian.PutUint32(oldData[16384+i+8:], 7)
	}

	// Shift sections in newData and relocate table addresses by +0x1200.
	newData := make([]byte, totalSize+1024)
	copy(newData[:512], bytes.Repeat([]byte{0x90}, 512))
	copy(newData[512:], oldData)
	for i := 0; i < 4096; i += 8 {
		binary.LittleEndian.PutUint32(newData[512+1024+i:], uint32(0x400000+0x1200+i*16))
	}
	for i := 0; i < 3072; i += 12 {
		binary.LittleEndian.PutUint32(newData[512+16384+i:], uint32(0x800000+0x1200+i*24))
	}
	// Modify across chunk boundary (2 MiB).
	boundary := 2 << 20
	for i := boundary - 32; i < boundary+32; i++ {
		newData[i] ^= 0x0f
	}

	patch, err := Create(oldData, newData)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if len(patch) >= len(newData)/4 {
		t.Fatalf("expected compact multi-chunk patch, got %d bytes (vs %d)", len(patch), len(newData))
	}
	rebuilt, err := Apply(oldData, patch)
	if err != nil {
		t.Fatalf("Apply: %v", err)
	}
	if !bytes.Equal(rebuilt, newData) {
		t.Fatal("multi-chunk rebuilt binary mismatch")
	}
}

func TestApplySecurityAndValidationErrors(t *testing.T) {
	oldData := []byte("0123456789abcdef0123456789abcdef")
	newData := []byte("0123456789ABCDEF0123456789abcdef-extra")
	validPatch, err := Create(oldData, newData)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}

	t.Run("truncated_header", func(t *testing.T) {
		if _, err := Apply(oldData, validPatch[:HeaderSize-1]); err == nil {
			t.Fatal("expected error for truncated header")
		}
	})

	t.Run("bad_magic", func(t *testing.T) {
		bad := append([]byte(nil), validPatch...)
		copy(bad[:8], "BADMAGIC")
		if _, err := Apply(oldData, bad); err == nil {
			t.Fatal("expected error for bad magic")
		}
	})

	t.Run("new_size_exceeds_max", func(t *testing.T) {
		bad := append([]byte(nil), validPatch...)
		binary.LittleEndian.PutUint64(bad[8:16], MaxNewSize+1)
		if _, err := Apply(oldData, bad); err == nil {
			t.Fatal("expected error when newSize > MaxNewSize")
		}
	})

	t.Run("uint64_overflow_stream_lengths", func(t *testing.T) {
		bad := append([]byte(nil), validPatch...)
		binary.LittleEndian.PutUint64(bad[16:24], math.MaxUint64-10)
		binary.LittleEndian.PutUint64(bad[24:32], 20)
		if _, err := Apply(oldData, bad); err == nil {
			t.Fatal("expected error for uint64 overflow in stream lengths")
		}
	})

	t.Run("trailing_bytes", func(t *testing.T) {
		bad := append(append([]byte(nil), validPatch...), 0x00)
		if _, err := Apply(oldData, bad); err == nil {
			t.Fatal("expected error for trailing bytes")
		}
	})

	t.Run("truncated_stream_body", func(t *testing.T) {
		if _, err := Apply(oldData, validPatch[:len(validPatch)-1]); err == nil {
			t.Fatal("expected error for truncated patch body")
		}
	})

	t.Run("corrupt_zstd", func(t *testing.T) {
		bad := append([]byte(nil), validPatch...)
		bad[HeaderSize+2] ^= 0xff
		if _, err := Apply(oldData, bad); err == nil {
			t.Fatal("expected error for corrupt zstd stream")
		}
	})

	t.Run("oversized_decompressed_diff_bomb", func(t *testing.T) {
		ctrl := appendCtrlTriple(nil, 4, 0, 0)
		// Claim newSize=4, but diff decompresses to 8192 bytes.
		bomb := buildRawPatch(t, 4, ctrl, make([]byte, 8192), nil)
		if _, err := Apply(oldData, bomb); err == nil {
			t.Fatal("expected error for oversized decompressed diff stream")
		}
	})

	t.Run("invalid_ctrl_length_not_multiple_of_24", func(t *testing.T) {
		bad := buildRawPatch(t, 4, []byte{1, 2, 3, 4}, make([]byte, 4), nil)
		if _, err := Apply(oldData, bad); err == nil {
			t.Fatal("expected error for ctrl length not divisible by 24")
		}
	})

	t.Run("negative_ctrl_lengths", func(t *testing.T) {
		ctrl := appendCtrlTriple(nil, -1, 5, 0)
		bad := buildRawPatch(t, 4, ctrl, nil, make([]byte, 4))
		if _, err := Apply(oldData, bad); err == nil {
			t.Fatal("expected error for negative ctrl length")
		}
	})

	t.Run("ctrl_add_plus_extra_overflow", func(t *testing.T) {
		ctrl := appendCtrlTriple(nil, math.MaxInt64, 1, 0)
		bad := buildRawPatch(t, 4, ctrl, make([]byte, 4), nil)
		if _, err := Apply(oldData, bad); err == nil {
			t.Fatal("expected error for ctrl add+extra overflow")
		}
	})

	t.Run("wrong_old_data_too_short", func(t *testing.T) {
		if _, err := Apply(oldData[:4], validPatch); err == nil {
			t.Fatal("expected error when oldData is shorter than patch expects")
		}
	})

	t.Run("negative_old_pos_read_out_of_bounds", func(t *testing.T) {
		var ctrl []byte
		ctrl = appendCtrlTriple(ctrl, 0, 0, -5)
		ctrl = appendCtrlTriple(ctrl, 4, 0, 0)
		bad := buildRawPatch(t, 4, ctrl, make([]byte, 4), nil)
		if _, err := Apply(oldData, bad); err == nil {
			t.Fatal("expected error for negative oldPos read")
		}
	})

	t.Run("seek_old_pos_overflow", func(t *testing.T) {
		var ctrl []byte
		ctrl = appendCtrlTriple(ctrl, 1, 0, math.MaxInt64)
		bad := buildRawPatch(t, 1, ctrl, []byte{0}, nil)
		if _, err := Apply(oldData, bad); err == nil {
			t.Fatal("expected error for oldPos int64 overflow")
		}
	})

	t.Run("unconsumed_diff_or_short_new_pos", func(t *testing.T) {
		ctrl := appendCtrlTriple(nil, 2, 0, 0)
		bad := buildRawPatch(t, 4, ctrl, make([]byte, 2), nil)
		if _, err := Apply(oldData, bad); err == nil {
			t.Fatal("expected error when newPos != newSize")
		}

		ctrl2 := appendCtrlTriple(nil, 2, 0, 0)
		bad2 := buildRawPatch(t, 2, ctrl2, make([]byte, 4), nil)
		if _, err := Apply(oldData, bad2); err == nil {
			t.Fatal("expected error when diff stream is not fully consumed")
		}
	})
}

func TestCreateRejectsExceedingMaxNewSize(t *testing.T) {
	oversized := make([]byte, MaxNewSize+1)
	if _, err := Create(nil, oversized); err == nil {
		t.Fatal("expected error when newData exceeds MaxNewSize")
	}
}
