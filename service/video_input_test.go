package service

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"io"
	"net/http"
	"testing"

	"github.com/abema/go-mp4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type videoRangeTransport func(req *http.Request) (*http.Response, error)

func (f videoRangeTransport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func TestInputMovieTimeline(t *testing.T) {
	var header bytes.Buffer
	_, err := mp4.Marshal(&header, &mp4.Mvhd{Timescale: 1000, DurationV0: 5056}, mp4.Context{})
	require.NoError(t, err)
	box := func(name string, payload []byte) []byte {
		b := make([]byte, len(payload)+8)
		binary.BigEndian.PutUint32(b, uint32(len(b)))
		copy(b[4:], name)
		copy(b[8:], payload)
		return b
	}
	track := func(kind string, width, height uint32) []byte {
		var tkhd bytes.Buffer
		_, err := mp4.Marshal(&tkhd, &mp4.Tkhd{Width: width << 16, Height: height << 16}, mp4.Context{})
		require.NoError(t, err)
		handler := make([]byte, 24)
		copy(handler[8:], kind)
		return box("trak", append(box("tkhd", tkhd.Bytes()), box("mdia", box("hdlr", handler))...))
	}
	mvhd := box("mvhd", header.Bytes())
	movie := box("moov", mvhd)
	large := box("mdat", make([]byte, 70000))
	audio := track("soun", 4096, 2160)
	portrait := track("vide", 720, 1280)
	withTracks := box("moov", bytes.Join([][]byte{mvhd, audio, portrait, track("vide", 1920, 1080)}, nil))
	for _, tc := range []struct {
		body  []byte
		reads int
		probe InputMediaProbe
		edge  int
		err   error
	}{
		{movie, 1, InputVideoTimeline, 0, nil},
		{append(bytes.Clone(large), movie...), 2, InputVideoWithSize, 0, nil},
		{bytes.Repeat(large, 5), 3, InputVideoWithSize, 0, errVideoMetadata},
		{movie[:23], 1, InputVideoWithSize, 0, errVideoMetadata},
		{box("moov", box("mvhd", make([]byte, 100))), 1, InputVideoWithSize, 0, errVideoMetadata},
		{box("moov", append(mvhd, portrait...)), 1, InputVideoForUpscale, 720, nil},
		{append(bytes.Clone(large), withTracks...), 2, InputVideoForUpscale, 1080, nil},
		{append(box("free", make([]byte, (64<<10)-12)), withTracks...), 2, InputVideoForUpscale, 1080, nil},
		{box("moov", append(mvhd, audio...)), 1, InputVideoForUpscale, 0, errVideoResolution},
		{box("moov", append(mvhd, track("vide", 0, 720)...)), 1, InputVideoForUpscale, 0, errVideoResolution},
		{movie, 1, InputVideoForUpscale, 0, errVideoResolution},
	} {
		reads := 0
		client := &http.Client{Transport: videoRangeTransport(func(req *http.Request) (*http.Response, error) {
			reads++
			assert.Empty(t, req.Header.Get("Authorization"))
			assert.Empty(t, req.Header.Get("Cookie"))
			var start, end int
			_, err := fmt.Sscanf(req.Header.Get("Range"), "bytes=%d-%d", &start, &end)
			require.NoError(t, err)
			require.Less(t, start, len(tc.body))
			require.LessOrEqual(t, end-start+1, 64<<10)
			end = min(end, len(tc.body)-1)
			return &http.Response{StatusCode: http.StatusPartialContent, Header: http.Header{"Content-Range": {fmt.Sprintf("bytes %d-%d/%d", start, end, len(tc.body))}}, Body: io.NopCloser(bytes.NewReader(tc.body[start : end+1]))}, nil
		})}
		info, err := readInputMedia(t.Context(), client, "https://media.example/input.mp4", tc.probe)
		assert.Equal(t, tc.reads, reads)
		require.ErrorIs(t, err, tc.err)
		if err == nil {
			assert.InDelta(t, 5.056, info.Seconds, 1e-8)
			assert.Equal(t, int64(len(tc.body)), info.Bytes)
			assert.Equal(t, tc.edge, info.ShortEdge)
		}
	}
}

func TestInputMediaByteRanges(t *testing.T) {
	for _, tc := range []struct {
		status        int
		rangeHeader   string
		contentLength int64
		encoding      string
		want          int64
	}{
		{206, "bytes 0-0/123456789", 1, "identity", 123456789},
		{200, "", 987654, "", 987654},
		{206, "bytes 0-0/*", 1, "", 0},
		{206, "bytes 0-0/18446744073709551615", 1, "", 0},
		{206, "bytes 0-0/0", 1, "", 0},
		{206, "bytes 0-0/1 extra", 1, "", 0},
		{206, "bytes 1-1/2", 1, "", 0},
		{206, "bytes 0-1/2", 1, "", 0},
		{206, "bytes 0-0/2", 2, "", 0},
		{200, "", -1, "", 0},
		{200, "", 10, "gzip", 0},
		{302, "", 20, "", 0},
	} {
		client := &http.Client{Transport: videoRangeTransport(func(req *http.Request) (*http.Response, error) {
			assert.Equal(t, "bytes=0-0", req.Header.Get("Range"))
			assert.Equal(t, "identity", req.Header.Get("Accept-Encoding"))
			header := http.Header{"Content-Encoding": {tc.encoding}}
			if tc.rangeHeader != "" {
				header.Set("Content-Range", tc.rangeHeader)
			}
			return &http.Response{StatusCode: tc.status, Header: header, ContentLength: tc.contentLength, Body: io.NopCloser(bytes.NewReader([]byte{1}))}, nil
		})}
		media, err := readInputMedia(t.Context(), client, "https://media.example/asset", InputAssetSize)
		if tc.want == 0 {
			require.Error(t, err, "%+v", tc)
			continue
		}
		require.NoError(t, err)
		assert.Equal(t, InputMediaInfo{Bytes: tc.want}, media)
	}
}

func TestInputMovieRequiresConsistentObjectSize(t *testing.T) {
	reads := 0
	client := &http.Client{Transport: videoRangeTransport(func(req *http.Request) (*http.Response, error) {
		reads++
		block := make([]byte, 64<<10)
		binary.BigEndian.PutUint32(block, 70000)
		copy(block[4:], "mdat")
		rangeHeader := "bytes 0-65535/200000"
		if reads == 2 {
			assert.Equal(t, "bytes=70000-135535", req.Header.Get("Range"))
			rangeHeader = "bytes 70000-135535/200001"
		}
		return &http.Response{StatusCode: http.StatusPartialContent, Header: http.Header{"Content-Range": {rangeHeader}}, Body: io.NopCloser(bytes.NewReader(block))}, nil
	})}
	_, err := readInputMedia(t.Context(), client, "https://media.example/source.mp4", InputVideoWithSize)
	require.ErrorIs(t, err, errInputMediaSize)
	assert.Equal(t, 2, reads)
}

func TestInputMovieSizingDoesNotChangeTimelineOnlySupport(t *testing.T) {
	var header bytes.Buffer
	_, err := mp4.Marshal(&header, &mp4.Mvhd{Timescale: 100, DurationV0: 430}, mp4.Context{})
	require.NoError(t, err)
	movie := make([]byte, 16)
	binary.BigEndian.PutUint32(movie, uint32(header.Len()+16))
	copy(movie[4:], "moov")
	binary.BigEndian.PutUint32(movie[8:], uint32(header.Len()+8))
	copy(movie[12:], "mvhd")
	movie = append(movie, header.Bytes()...)
	client := &http.Client{Transport: videoRangeTransport(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusOK, ContentLength: -1, Body: io.NopCloser(bytes.NewReader(movie))}, nil
	})}
	info, err := readInputMedia(t.Context(), client, "https://media.example/source.mp4", InputVideoTimeline)
	require.NoError(t, err)
	assert.InDelta(t, 4.3, info.Seconds, 1e-8)
	_, err = readInputMedia(t.Context(), client, "https://media.example/source.mp4", InputVideoWithSize)
	require.ErrorIs(t, err, errInputMediaSize)
}

func TestInputMovieOnlyAcceptsPublicHTTPS(t *testing.T) {
	policy, enabled, err := videoInputProtection()
	require.NoError(t, err)
	require.True(t, enabled)
	assert.True(t, policy.ApplyIPFilterForDomain)
	assert.Error(t, policy.ValidateNetworkTarget("127.0.0.1", 443))
	for _, address := range []string{"http://media.example/file", "https://user@media.example/file", "https://media.example:8080/file"} {
		client := &http.Client{Transport: videoRangeTransport(func(*http.Request) (*http.Response, error) {
			t.Fatal("unexpected network request")
			return nil, nil
		})}
		_, err = readInputMedia(t.Context(), client, address, InputVideoWithSize)
		require.ErrorIs(t, err, errVideoMetadata)
	}
}
