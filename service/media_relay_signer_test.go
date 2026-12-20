package service

import (
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestPresignAliyunOSSV1Put(t *testing.T) {
	cfg := operation_setting.MediaRelaySetting{
		Enabled:           true,
		Provider:          operation_setting.MediaRelayProviderAliyunOSS,
		Endpoint:          "https://oss-cn-hongkong.aliyuncs.com",
		Region:            "oss-cn-hongkong",
		Bucket:            "magirouter-media-hk",
		PublicBaseURL:     "https://media-hk.magirouter.com",
		KeyPrefix:         "magicanva/media",
		AccessKeyId:       "LTAI5tDemo",
		AccessKeySecret:   "DemoSecretKey",
		PresignTTLSeconds: 600,
	}
	now := time.Date(2026, 11, 25, 10, 0, 0, 0, time.UTC)
	key := BuildMediaRelayObjectKey(cfg.KeyPrefix, 7, "2026-11-25", "abcdef0123456789", "clip.mp4", "video/mp4")
	presigned, err := PresignMediaPutUpload(cfg, key, "video/mp4", now)
	require.NoError(t, err)

	parsed, err := url.Parse(presigned.UploadURL)
	require.NoError(t, err)
	assert.Equal(t, "magirouter-media-hk.oss-cn-hongkong.aliyuncs.com", parsed.Host)
	assert.Equal(t, "LTAI5tDemo", parsed.Query().Get("OSSAccessKeyId"))
	assert.NotEmpty(t, parsed.Query().Get("Signature"))
	assert.Equal(t, "video/mp4", presigned.UploadHeaders["Content-Type"])
	assert.Equal(t, "https://media-hk.magirouter.com/"+key, presigned.PublicURL)
}

func TestPresignS3V4Put(t *testing.T) {
	cfg := operation_setting.MediaRelaySetting{
		Enabled:           true,
		Provider:          operation_setting.MediaRelayProviderS3,
		Endpoint:          "https://s3.example.com",
		Region:            "auto",
		Bucket:            "media-bucket",
		ForcePathStyle:    true,
		KeyPrefix:         "magicanva/media",
		AccessKeyId:       "AKIAEXAMPLE",
		AccessKeySecret:   "SECRETEXAMPLE",
		PresignTTLSeconds: 600,
	}
	now := time.Date(2026, 11, 25, 10, 0, 0, 0, time.UTC)
	presigned, err := PresignMediaPutUpload(cfg, "magicanva/media/u1/20261125/test.png", "image/png", now)
	require.NoError(t, err)

	parsed, err := url.Parse(presigned.UploadURL)
	require.NoError(t, err)
	assert.Equal(t, "s3.example.com", parsed.Host)
	assert.Equal(t, "/media-bucket/magicanva/media/u1/20261125/test.png", parsed.Path)
	assert.Equal(t, "AWS4-HMAC-SHA256", parsed.Query().Get("X-Amz-Algorithm"))
	assert.NotEmpty(t, parsed.Query().Get("X-Amz-Signature"))
	assert.Equal(t, "https://s3.example.com/media-bucket/magicanva/media/u1/20261125/test.png", presigned.PublicURL)
}

func TestMediaRelaySecurityConstraints(t *testing.T) {
	_, err := ValidateMediaRelayContentType("text/html")
	assert.Error(t, err)
	_, err = ValidateMediaRelayContentType("image/svg+xml")
	assert.Error(t, err)
	mimeType, err := ValidateMediaRelayContentType("image/png; charset=utf-8")
	require.NoError(t, err)
	assert.Equal(t, "image/png", mimeType)

	assert.False(t, isSafeMediaExt(".html"))
	assert.False(t, isSafeMediaExt(".svg"))
	assert.True(t, isSafeMediaExt(".mp4"))

	assert.True(t, IsUserMediaRelayObjectKey("magicanva/media", 42, "magicanva/media/u42/20261125/file.png"))
	assert.False(t, IsUserMediaRelayObjectKey("magicanva/media", 42, "magicanva/media/u7/20261125/file.png"))
	assert.False(t, IsUserMediaRelayObjectKey("magicanva/media", 42, "magicanva/media/task-artifacts/20261125/a.png"))

	cfg := operation_setting.MediaRelaySetting{
		Enabled:           true,
		Provider:          operation_setting.MediaRelayProviderS3,
		Endpoint:          "https://s3.example.com",
		Region:            "auto",
		Bucket:            "media-bucket",
		ForcePathStyle:    true,
		KeyPrefix:         "magicanva/media",
		AccessKeyId:       "AKIAEXAMPLE",
		AccessKeySecret:   "SECRETEXAMPLE",
		PresignTTLSeconds: 600,
	}
	presigned, err := PresignMediaPutUploadWithSize(cfg, "magicanva/media/u1/20261125/test.png", "image/png", 1024, time.Date(2026, 11, 25, 10, 0, 0, 0, time.UTC))
	require.NoError(t, err)
	parsed, err := url.Parse(presigned.UploadURL)
	require.NoError(t, err)
	assert.Equal(t, "content-length;content-type;host", parsed.Query().Get("X-Amz-SignedHeaders"))
}

const mediaCopySuccessXML = `<?xml version="1.0" encoding="UTF-8"?>
<CopyObjectResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><ETag>&quot;copied&quot;</ETag></CopyObjectResult>`

func mediaCopySettings(provider string) (source, destination operation_setting.MediaRelaySetting) {
	source = operation_setting.MediaRelaySetting{
		Enabled:         true,
		Provider:        provider,
		Endpoint:        "https://objects.example.invalid",
		Region:          "test-region",
		Bucket:          "originals",
		ForcePathStyle:  provider == operation_setting.MediaRelayProviderS3,
		AccessKeyId:     "test-id",
		AccessKeySecret: "test-secret",
	}
	destination = source
	destination.Bucket = "temporary"
	destination.PublicBaseURL = "https://public.example.invalid"
	return source, destination
}

func mockMediaCopyTransport(t *testing.T, transport roundTripFunc) {
	t.Helper()
	original := http.DefaultTransport
	http.DefaultTransport = transport
	t.Cleanup(func() { http.DefaultTransport = original })
}

func TestCopyMediaObject(t *testing.T) {
	for _, provider := range []string{operation_setting.MediaRelayProviderAliyunOSS, operation_setting.MediaRelayProviderS3} {
		t.Run(provider, func(t *testing.T) {
			src, dst := mediaCopySettings(provider)
			if provider == operation_setting.MediaRelayProviderS3 {
				src, dst = dst, src // 同一复制协议也用于恢复。
			}
			const key = "private/图 a+%?#.png"
			const target = "isolated/to +%.png"
			copySource := "/" + src.Bucket + "/private/%E5%9B%BE%20a%2B%25%3F%23.png"
			host, uri := dst.Bucket+".objects.example.invalid", "/isolated/to%20%2B%25.png"
			if dst.ForcePathStyle {
				host, uri = "objects.example.invalid", "/"+dst.Bucket+uri
			}
			var methods []string
			mockMediaCopyTransport(t, func(req *http.Request) (*http.Response, error) {
				methods = append(methods, req.Method)
				require.Equal(t, host, req.URL.Host)
				require.Equal(t, uri, req.URL.EscapedPath())
				require.Empty(t, req.URL.RawQuery)
				require.Nil(t, req.Body)
				require.Zero(t, req.ContentLength)
				require.True(t, req.Header.Get("Authorization") != "")
				if req.Method == http.MethodHead {
					require.Empty(t, req.Header.Get("x-amz-copy-source"))
					require.Empty(t, req.Header.Get("x-oss-copy-source"))
					return &http.Response{StatusCode: http.StatusOK, ContentLength: 123, Body: http.NoBody}, nil
				}
				require.Equal(t, http.MethodPut, req.Method)
				require.Equal(t, "image/png", req.Header.Get("Content-Type"))
				assertMediaCopySignature(t, req, dst, copySource, target)
				return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(mediaCopySuccessXML))}, nil
			})
			err := CopyMediaObject(context.Background(), src, dst, key, target, "image/png; charset=utf-8", 123)
			require.NoError(t, err)
			require.Equal(t, []string{http.MethodPut, http.MethodHead}, methods)
		})
	}
}

func assertMediaCopySignature(t *testing.T, req *http.Request, cfg operation_setting.MediaRelaySetting, source, target string) {
	t.Helper()
	var expected string
	if cfg.Provider == operation_setting.MediaRelayProviderAliyunOSS {
		require.Equal(t, source, req.Header.Get("x-oss-copy-source"))
		require.NotEmpty(t, req.Header.Get("Date"))
		mac := hmac.New(sha1.New, []byte(cfg.AccessKeySecret))
		fmt.Fprintf(mac, "PUT\n\nimage/png\n%s\nx-oss-copy-source:%s\n/%s/%s", req.Header.Get("Date"), source, cfg.Bucket, target)
		expected = "OSS " + cfg.AccessKeyId + ":" + base64.StdEncoding.EncodeToString(mac.Sum(nil))
	} else {
		require.Equal(t, source, req.Header.Get("x-amz-copy-source"))
		require.Equal(t, emptySHA256Hex, req.Header.Get("x-amz-content-sha256"))
		stamp := req.Header.Get("x-amz-date")
		require.Len(t, stamp, 16)
		const headers = "content-type;host;x-amz-content-sha256;x-amz-copy-source;x-amz-date"
		canonical := fmt.Sprintf("PUT\n%s\n\ncontent-type:image/png\nhost:%s\nx-amz-content-sha256:%s\nx-amz-copy-source:%s\nx-amz-date:%s\n\n%s\n%s",
			req.URL.EscapedPath(), req.URL.Host, emptySHA256Hex, source, stamp, headers, emptySHA256Hex)
		scope := stamp[:8] + "/" + cfg.Region + "/s3/aws4_request"
		toSign := "AWS4-HMAC-SHA256\n" + stamp + "\n" + scope + "\n" + sha256HexString(canonical)
		key := deriveAWSV4SigningKey(cfg.AccessKeySecret, stamp[:8], cfg.Region, "s3")
		expected = fmt.Sprintf("AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
			cfg.AccessKeyId, scope, headers, hex.EncodeToString(hmacSHA256Bytes(key, toSign)))
	}
	require.True(t, req.Header.Get("Authorization") == expected, "copy signature does not match the encoded source and destination")
}

func TestCopyMediaObjectFailures(t *testing.T) {
	for _, tc := range []struct {
		name       string
		putStatus  int
		body       string
		headStatus int
		headSize   int64
		rejected   bool
	}{
		{"denied", 403, "private-error-detail", 0, 0, true},
		{"missing source", 404, "", 0, 0, true},
		{"embedded error", 200, "<Error><Code>NoSuchKey</Code><Message>private-error-detail</Message></Error>", 0, 0, true},
		{"timeout", 408, "", 0, 0, false},
		{"proxy interrupted", 499, "", 0, 0, false},
		{"server error", 503, "<Error/>", 0, 0, false},
		{"transport failure", 0, "", 0, 0, false},
		{"copy redirect", 307, "", 0, 0, false},
		{"no result", 204, "", 0, 0, false},
		{"truncated", 200, "<CopyObjectResult><ETag>abc</ETag>", 0, 0, false},
		{"missing etag", 200, "<CopyObjectResult/>", 0, 0, false},
		{"empty etag", 200, `<CopyObjectResult><ETag>""</ETag></CopyObjectResult>`, 0, 0, false},
		{"wrong document", 200, "<Result><ETag>abc</ETag></Result>", 0, 0, false},
		{"trailing data", 200, mediaCopySuccessXML + "<Error/>", 0, 0, false},
		{"oversized", 200, mediaCopySuccessXML + strings.Repeat(" ", 128<<10), 0, 0, false},
		{"head redirect", 200, mediaCopySuccessXML, 307, 123, false},
		{"missing destination", 200, mediaCopySuccessXML, 404, 0, false},
		{"head denied", 200, mediaCopySuccessXML, 403, 0, false},
		{"missing length", 200, mediaCopySuccessXML, 200, -1, false},
		{"wrong length", 200, mediaCopySuccessXML, 200, 124, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, provider := range []string{operation_setting.MediaRelayProviderAliyunOSS, operation_setting.MediaRelayProviderS3} {
				src, dst := mediaCopySettings(provider)
				var methods []string
				mockMediaCopyTransport(t, func(req *http.Request) (*http.Response, error) {
					methods = append(methods, req.Method)
					require.LessOrEqual(t, len(methods), 2)
					status, body := tc.putStatus, tc.body
					if req.Method == http.MethodHead {
						status, body = tc.headStatus, ""
					}
					if status == 0 {
						return nil, io.ErrUnexpectedEOF
					}
					return &http.Response{
						StatusCode:    status,
						Header:        http.Header{"Location": {"https://redirect.example.invalid/"}},
						Body:          io.NopCloser(strings.NewReader(body)),
						ContentLength: tc.headSize,
					}, nil
				})
				err := CopyMediaObject(context.Background(), src, dst, "from", "to", "image/png", 123)
				require.Error(t, err)
				assert.Equal(t, tc.rejected, errors.Is(err, ErrMediaCopyRejected))
				assert.NotContains(t, err.Error(), "private-error-detail")
				want := []string{http.MethodPut}
				if tc.headStatus != 0 {
					want = append(want, http.MethodHead)
				}
				assert.Equal(t, want, methods)
			}
		})
	}
}

func TestCopyMediaObjectValidation(t *testing.T) {
	mockMediaCopyTransport(t, func(*http.Request) (*http.Response, error) {
		t.Fatal("invalid copy must not reach storage")
		return nil, nil
	})
	src, dst := mediaCopySettings(operation_setting.MediaRelayProviderS3)
	for _, alter := range []func(*operation_setting.MediaRelaySetting){
		func(c *operation_setting.MediaRelaySetting) { c.Enabled = false },
		func(c *operation_setting.MediaRelaySetting) { c.Bucket = strings.ToUpper(src.Bucket) },
		func(c *operation_setting.MediaRelaySetting) { c.Bucket = "temporary/other" },
		func(c *operation_setting.MediaRelaySetting) { c.Bucket = "temporary@host" },
		func(c *operation_setting.MediaRelaySetting) {
			c.Provider = operation_setting.MediaRelayProviderAliyunOSS
		},
		func(c *operation_setting.MediaRelaySetting) { c.Region = "another-region" },
		func(c *operation_setting.MediaRelaySetting) { c.Endpoint = "https://another.example.invalid" },
		func(c *operation_setting.MediaRelaySetting) { c.ForcePathStyle = false },
		func(c *operation_setting.MediaRelaySetting) { c.AccessKeyId = "different" },
		func(c *operation_setting.MediaRelaySetting) { c.AccessKeySecret = "different" },
	} {
		other := dst
		alter(&other)
		assert.ErrorIs(t, CopyMediaObject(context.Background(), src, other, "from", "to", "image/png", 123), ErrMediaCopyRejected)
	}
	for _, key := range []string{"", ".", "../object", "dir/../object", "dir//object", "dir\\object", "object\r\n"} {
		assert.ErrorIs(t, CopyMediaObject(context.Background(), src, dst, key, "to", "image/png", 123), ErrMediaCopyRejected)
		assert.ErrorIs(t, CopyMediaObject(context.Background(), src, dst, "from", key, "image/png", 123), ErrMediaCopyRejected)
	}
	assert.ErrorIs(t, CopyMediaObject(context.Background(), src, dst, "from", "to", "image/png", 0), ErrMediaCopyRejected)
	assert.ErrorIs(t, CopyMediaObject(context.Background(), src, dst, "from", "to", "text/html", 123), ErrMediaCopyRejected)
}
