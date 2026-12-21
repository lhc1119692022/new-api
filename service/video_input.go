package service

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/abema/go-mp4"
)

// A client-supplied media URL is never a channel origin. Apply the site's
// fetch policy plus a public HTTPS-only dial check, without forwarding any
// gateway credentials, cookies, proxy credentials or redirects.
var videoInputClient = func() *http.Client {
	client := newProtectedFetchHTTPClientWithProxy(nil, nil, videoInputProtection, func(*http.Request) (*url.URL, error) { return nil, nil })
	// A channel's TLS opt-out must never apply to client-selected assets.
	client.Transport.(*ssrfProtectedRoundTripper).transportFor(nil).TLSClientConfig = nil
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	client.Timeout = 8 * time.Second
	return client
}()

var errVideoMetadata = errors.New("cannot verify the input video's MP4 duration; provide a publicly accessible HTTPS MP4 with readable metadata")

var errInputMediaSize = errors.New("cannot verify the input media size; provide a public HTTPS URL with a valid object length")
var errVideoResolution = errors.New("cannot verify the input video's MP4 resolution")

// InputMediaProbe selects the facts needed before reservation. Seedance only
// needs the timeline; only upscale needs to inspect the movie's tracks.
type InputMediaProbe uint8

const (
	InputVideoTimeline InputMediaProbe = iota
	InputVideoWithSize
	InputVideoForUpscale
	InputAssetSize
)

// InputMediaInfo describes an original input, never the returned video.
type InputMediaInfo struct {
	Seconds   float64
	Bytes     int64
	ShortEdge int
}

// InputVideoDuration only needs a readable movie timeline, not its byte count.
func InputVideoDuration(ctx context.Context, address string) (float64, error) {
	info, err := MeasureInputMedia(ctx, address, InputVideoTimeline)
	return info.Seconds, err
}

// MeasureInputMedia reads a public HTTPS asset without requesting its full body.
func MeasureInputMedia(ctx context.Context, address string, probe InputMediaProbe) (InputMediaInfo, error) {
	return readInputMedia(ctx, videoInputClient, address, probe)
}

const inputVideoBlock = 64 << 10

type inputMediaReader struct {
	client  *http.Client
	req     *http.Request
	chunk   []byte
	start   uint64
	total   int64
	partial bool
	reads   int
	boxes   int
}

func readInputMedia(ctx context.Context, client *http.Client, address string, probe InputMediaProbe) (InputMediaInfo, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil || req.URL.Scheme != "https" || req.URL.Hostname() == "" || req.URL.User != nil || req.URL.Fragment != "" || (req.URL.Port() != "" && req.URL.Port() != "443") {
		if probe == InputAssetSize {
			return InputMediaInfo{}, errInputMediaSize
		}
		return InputMediaInfo{}, errVideoMetadata
	}
	req.Header.Set("Accept-Encoding", "identity")
	r := inputMediaReader{client: client, req: req}
	length := inputVideoBlock
	if probe == InputAssetSize {
		length = 1
	}
	if err = r.fetch(0, length); err != nil {
		if probe == InputAssetSize {
			return InputMediaInfo{}, errInputMediaSize
		}
		return InputMediaInfo{}, err
	}
	if probe != InputVideoTimeline && r.total <= 0 {
		return InputMediaInfo{}, errInputMediaSize
	}
	info := InputMediaInfo{Bytes: r.total}
	if probe == InputAssetSize {
		return info, nil
	}
	// Skip mdat and other payloads. A duration-only source can have an
	// unknown length, but every movie child must fit its declared parent.
	end := ^uint64(0)
	if r.total > 0 {
		end = uint64(r.total)
	}
	inMovie := false
	for pos := uint64(0); pos < end; {
		box, err := r.box(pos, end)
		if err != nil {
			return InputMediaInfo{}, err
		}
		pos = box.end
		if !inMovie {
			if box.kind == mp4.BoxTypeMoov() {
				inMovie, pos, end = true, box.payload, box.end
			}
			continue
		}
		switch box.kind {
		case mp4.BoxTypeMvhd():
			var header mp4.Mvhd
			if info.Seconds != 0 || r.header(box, &header) != nil || header.Timescale == 0 || header.GetDuration() == 0 {
				return InputMediaInfo{}, errVideoMetadata
			}
			info.Seconds = float64(header.GetDuration()) / float64(header.Timescale)
			if probe != InputVideoForUpscale {
				return info, nil
			}
		case mp4.BoxTypeTrak():
			if probe == InputVideoForUpscale {
				edge, err := r.videoShortEdge(box)
				if err != nil {
					return InputMediaInfo{}, err
				}
				info.ShortEdge = max(info.ShortEdge, edge)
			}
		}
	}
	if info.Seconds == 0 {
		return InputMediaInfo{}, errVideoMetadata
	}
	if info.ShortEdge == 0 {
		return InputMediaInfo{}, errVideoResolution
	}
	return info, nil
}

// A 206 Content-Length describes the range, not the object. A server ignoring
// Range may return 200 only for the first block, with the full object length.
func (r *inputMediaReader) fetch(offset uint64, length int) error {
	if r.reads >= 3 || r.reads > 0 && !r.partial {
		return errVideoMetadata
	}
	r.reads++
	req := r.req.Clone(r.req.Context())
	req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", offset, offset+uint64(length)-1))
	resp, err := r.client.Do(req)
	if err != nil {
		return errVideoMetadata
	}
	defer resp.Body.Close()
	if encoding := resp.Header.Get("Content-Encoding"); resp.Uncompressed || encoding != "" && !strings.EqualFold(encoding, "identity") {
		return errInputMediaSize
	}
	total := max(resp.ContentLength, 0)
	want := int64(length)
	switch resp.StatusCode {
	case http.StatusPartialContent:
		interval, size, ok := strings.Cut(resp.Header.Get("Content-Range"), "/")
		last, found := strings.CutPrefix(interval, "bytes "+strconv.FormatUint(offset, 10)+"-")
		end, parseErr := strconv.ParseUint(last, 10, 63)
		if !ok || !found || len(resp.Header.Values("Content-Range")) != 1 || parseErr != nil || end < offset || end-offset >= uint64(length) {
			return errInputMediaSize
		}
		want = int64(end-offset) + 1
		if resp.ContentLength > 0 && resp.ContentLength != want {
			return errInputMediaSize
		}
		total = 0
		if size != "*" {
			n, err := strconv.ParseUint(size, 10, 63)
			if err != nil || n <= end {
				return errInputMediaSize
			}
			total = int64(n)
		}
		r.partial = true
	case http.StatusOK:
		if offset != 0 || resp.Header.Get("Content-Range") != "" {
			return errInputMediaSize
		}
		if total > 0 {
			want = min(want, total)
		}
	default:
		return errVideoMetadata
	}
	if r.reads > 1 && r.total != total {
		return errInputMediaSize
	}
	chunk, err := io.ReadAll(io.LimitReader(resp.Body, want))
	if err != nil || len(chunk) == 0 || (r.partial || total > 0) && int64(len(chunk)) != want {
		return errVideoMetadata
	}
	r.start, r.chunk, r.total = offset, chunk, total
	return nil
}

// The byte and box budgets also apply to malformed containers. Fetch another
// block only when a header actually crosses a boundary or follows a large box.
func (r *inputMediaReader) window(offset, size uint64) ([]byte, error) {
	if offset < r.start || offset-r.start+size > uint64(len(r.chunk)) {
		if err := r.fetch(offset, inputVideoBlock); err != nil {
			return nil, err
		}
		if uint64(len(r.chunk)) < size {
			return nil, errVideoMetadata
		}
	}
	return r.chunk[offset-r.start : offset-r.start+size], nil
}

type inputMovieBox struct {
	kind    mp4.BoxType
	payload uint64
	end     uint64
}

func (r *inputMediaReader) box(pos, end uint64) (inputMovieBox, error) {
	if r.boxes >= 64 || end-pos < 8 {
		return inputMovieBox{}, errVideoMetadata
	}
	r.boxes++
	data, err := r.window(pos, 8)
	if err != nil {
		return inputMovieBox{}, err
	}
	if binary.BigEndian.Uint32(data) == 1 {
		if end-pos < 16 {
			return inputMovieBox{}, errVideoMetadata
		}
		data, err = r.window(pos, 16)
		if err != nil {
			return inputMovieBox{}, err
		}
	}
	box, err := mp4.ReadBoxInfo(bytes.NewReader(data))
	if err != nil || box.ExtendToEOF || box.Size < box.HeaderSize || box.Size > end-pos || r.total == 0 && box.Size > 1<<34 {
		return inputMovieBox{}, errVideoMetadata
	}
	return inputMovieBox{kind: box.Type, payload: pos + box.HeaderSize, end: pos + box.Size}, nil
}

func (r *inputMediaReader) header(box inputMovieBox, header mp4.IBox) error {
	size := box.end - box.payload
	if size == 0 || size > 128 {
		return errVideoMetadata
	}
	data, err := r.window(box.payload, size)
	if err != nil {
		return err
	}
	n, err := mp4.Unmarshal(bytes.NewReader(data), size, header, mp4.Context{})
	if err != nil || n != size {
		return errVideoMetadata
	}
	return nil
}

// Track dimensions are 16.16 display pixels. The short edge is unchanged by
// portrait rotation. Only a vide handler in this same track qualifies.
func (r *inputMediaReader) videoShortEdge(track inputMovieBox) (int, error) {
	var header mp4.Tkhd
	video := false
	for pos := track.payload; pos < track.end; {
		box, err := r.box(pos, track.end)
		if err != nil {
			return 0, err
		}
		pos = box.end
		switch box.kind {
		case mp4.BoxTypeTkhd():
			if err := r.header(box, &header); err != nil {
				return 0, errVideoResolution
			}
		case mp4.BoxTypeMdia():
			for p := box.payload; p < box.end; {
				child, err := r.box(p, box.end)
				if err != nil {
					return 0, err
				}
				p = child.end
				if child.kind == mp4.BoxTypeHdlr() && child.end-child.payload >= 12 {
					handler, err := r.window(child.payload+8, 4)
					if err != nil {
						return 0, err
					}
					video = string(handler) == "vide"
					break
				}
			}
		}
	}
	if !video {
		return 0, nil
	}
	if header.GetWidthInt() == 0 || header.GetHeightInt() == 0 {
		return 0, errVideoResolution
	}
	return int(min(header.GetWidthInt(), header.GetHeightInt())), nil
}

func videoInputProtection() (*common.SSRFProtection, bool, error) {
	policy, enabled, err := currentFetchProtection()
	if err != nil {
		return nil, true, err
	}
	if !enabled {
		policy = &common.SSRFProtection{AllowedPorts: []int{443}}
	}
	policy.AllowPrivateIp = false
	policy.ApplyIPFilterForDomain = true
	return policy, true, nil
}
