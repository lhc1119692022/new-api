package service

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/MoeForge/moego/ojson"
)

const (
	requestSummaryBodyLimit  = 64 << 20
	requestSummaryMediaHead  = 512 << 10
	requestSummaryMaxLength  = 8 << 10
	requestSummaryArrayItems = 20
	requestSummaryBase64Min  = 256
)

// Only known request containers can expose settings. An unrecognized parent
// (including credentials or arbitrary metadata) keeps its entire subtree opaque.
var requestSummaryContainers = map[string]bool{
	"generationconfig": true, "generation_config": true, "imageconfig": true, "image_config": true,
	"contents": true, "parts": true, "filedata": true, "file_data": true, "inlinedata": true, "inline_data": true,
}

var (
	requestSummarySize   = regexp.MustCompile(`(?i)^(auto|[0-9]{1,5}x[0-9]{1,5})$`)
	requestSummaryPixels = regexp.MustCompile(`(?i)^[1-9][0-9]?k$`)
	requestSummaryRatio  = regexp.MustCompile(`^[0-9]{1,3}:[0-9]{1,3}$`)
	requestSummaryCount  = regexp.MustCompile(`^[0-9]{1,2}$`)
)

// SummarizeRequestBody records request shape, media properties and narrowly
// validated settings for the administrators' error log, not arbitrary values.
func SummarizeRequestBody(contentType string, body io.Reader) string {
	mediaType, params, _ := mime.ParseMediaType(contentType)
	var summary requestSummary
	if strings.HasPrefix(mediaType, "multipart/") {
		summary.form(multipart.NewReader(body, params["boundary"]))
	} else {
		raw, err := io.ReadAll(io.LimitReader(body, requestSummaryBodyLimit+1))
		if err != nil || len(raw) > requestSummaryBodyLimit || !ojson.ValidBytes(raw) {
			return ""
		}
		summary.value("", ojson.ParseBytes(raw), true)
	}
	if summary.truncated {
		summary.WriteString("…")
	}
	return summary.String()
}

type requestSummary struct {
	strings.Builder
	truncated bool
}

func (s *requestSummary) write(text string) {
	if s.Len()+len(text) > requestSummaryMaxLength {
		s.truncated = true
	}
	if !s.truncated {
		s.WriteString(text)
	}
}

func (s *requestSummary) value(field string, value ojson.Result, knownContainer bool) {
	switch {
	case value.IsObject():
		s.write("{")
		first := true
		value.ForEach(func(key, item ojson.Result) bool {
			if !first {
				s.write(",")
			}
			first = false
			name := key.String()
			s.write(strconv.Quote(name) + ":")
			child := ""
			if knownContainer {
				child = strings.ToLower(name)
			}
			s.value(child, item, requestSummaryContainers[child])
			return !s.truncated
		})
		s.write("}")
	case value.IsArray():
		s.write("[")
		index := 0
		value.ForEach(func(_, item ojson.Result) bool {
			if index > 0 {
				s.write(",")
			}
			if index == requestSummaryArrayItems {
				s.write("…")
				return false
			}
			index++
			s.value("", item, knownContainer)
			return !s.truncated
		})
		s.write("]")
	case value.Type == ojson.String:
		s.write(describeRequestText(field, value.String()))
	case value.Type == ojson.Number:
		if (field == "candidatecount" || field == "candidate_count" || field == "n") && requestSummaryCount.MatchString(value.Raw) {
			s.write(value.Raw)
		} else {
			s.write("<number>")
		}
	case value.Type == ojson.True || value.Type == ojson.False:
		if field == "stream" {
			s.write(value.Raw)
		} else {
			s.write("<boolean>")
		}
	default:
		s.write("null")
	}
}

func (s *requestSummary) form(reader *multipart.Reader) {
	s.write("{")
	for index := 0; !s.truncated; index++ {
		part, err := reader.NextPart()
		if err != nil {
			break
		}
		if index > 0 {
			s.write(",")
		}
		name := part.FormName()
		s.write(strconv.Quote(name) + ":")
		head, _ := io.ReadAll(io.LimitReader(part, requestSummaryMediaHead))
		rest, _ := io.Copy(io.Discard, part)
		if part.FileName() != "" {
			s.write(describeRequestMedia(part.Header.Get("Content-Type"), head, int64(len(head))+rest))
		} else {
			s.write(describeRequestText(strings.ToLower(name), string(head)))
		}
	}
	s.write("}")
}

func describeRequestText(field, text string) string {
	switch field {
	case "image", "data", "b64_json":
		if embedded, ok := strings.CutPrefix(text, "data:"); ok {
			if mimeType, payload, ok := strings.Cut(embedded, ";base64,"); ok {
				return describeRequestBase64(mimeType, payload)
			}
		}
		if len(text) >= requestSummaryBase64Min {
			if _, err := base64.StdEncoding.DecodeString(text[:requestSummaryBase64Min]); err == nil {
				return describeRequestBase64("", text)
			}
		}
	case "fileuri", "file_uri":
		if link, err := url.Parse(text); err == nil && (link.Scheme == "http" || link.Scheme == "https") && link.Hostname() != "" {
			return "<url " + link.Hostname() + ">"
		}
	case "size":
		if requestSummarySize.MatchString(text) {
			return strconv.Quote(text)
		}
	case "imagesize", "image_size":
		if requestSummaryPixels.MatchString(text) {
			return strconv.Quote(text)
		}
	case "aspectratio", "aspect_ratio":
		if requestSummaryRatio.MatchString(text) {
			return strconv.Quote(text)
		}
	}
	return fmt.Sprintf("<text, %d characters>", utf8.RuneCountInString(text))
}

func describeRequestBase64(declared, payload string) string {
	head, _ := io.ReadAll(io.LimitReader(base64.NewDecoder(base64.StdEncoding, strings.NewReader(payload)), requestSummaryMediaHead))
	size := base64.StdEncoding.DecodedLen(len(payload)) - strings.Count(payload[max(0, len(payload)-2):], "=")
	return describeRequestMedia(declared, head, int64(size))
}

// describeRequestMedia names the type found in the data next to a different
// declared one: upstreams reject images whose type label is wrong.
func describeRequestMedia(declared string, head []byte, size int64) string {
	found, _, _ := strings.Cut(http.DetectContentType(head), ";")
	parts := []string{found}
	// A declared type can contain arbitrary parameters, filenames or labels.
	declared, _, _ = mime.ParseMediaType(declared)
	switch declared {
	case "image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/heic", "audio/mpeg", "audio/wav", "video/mp4", "video/webm":
		if declared != found {
			parts = append(parts, "declared as "+declared)
		}
	}
	if strings.HasPrefix(found, "image/") {
		if config, _, err := getImageConfig(bytes.NewReader(head)); err == nil {
			parts = append(parts, fmt.Sprintf("%dx%d", config.Width, config.Height))
		}
	}
	return "<" + strings.Join(append(parts, fmt.Sprintf("%.1f KB", float64(size)/1024)), ", ") + ">"
}
