package middleware

import (
	"bytes"
	"errors"
	"io"
	"maps"
	"net/http"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
	"gorm.io/gorm"
)

const fileContextKey = "relay_file"

var errRelayFileMissing = errors.New("file unavailable")

func BoundRelayFile(c *gin.Context) *model.RelayFile {
	value, _ := c.Get(fileContextKey)
	file, _ := value.(*model.RelayFile)
	return file
}

func FileAccountHash(base, key string) string {
	return common.GenerateHMAC(strings.TrimRight(base, "/") + "\x00" + key)
}

func fileErrorStatus(err error) int {
	if errors.Is(err, errRelayFileMissing) {
		return http.StatusNotFound
	}
	return invalidRequestStatus(err)
}

func fileModelRequest(c *gin.Context) (*ModelRequest, bool, error) {
	if c.Request.Method != http.MethodPost {
		file, err := model.FindRelayFile(c.Request.Context(), c.GetInt("id"), c.GetInt("token_id"), c.Param("id"))
		if err := bindRelayFile(c, file, err); err != nil {
			return nil, false, err
		}
		return &ModelRequest{Model: file.Model}, true, nil
	}
	if c.ContentType() != gin.MIMEMultipartPOSTForm {
		return nil, false, errors.New("expected multipart/form-data")
	}
	form, err := common.ParseMultipartFormReusable(c)
	if err != nil {
		return nil, false, err
	}
	defer form.RemoveAll()
	files, purposes := form.File["file"], form.Value["purpose"]
	if len(form.File) != 1 || len(files) != 1 || files[0].Size == 0 || len(purposes) != 1 || strings.TrimSpace(purposes[0]) == "" {
		return nil, false, errors.New("one file and purpose are required")
	}
	// The Files API has no model field. The optional gateway-only query
	// parameter chooses an eligible group/channel for subsequent inference.
	name := c.DefaultQuery("model", "gpt-6.3-astra")
	// Choose a verified account before upload: a file ID cannot move between upstreams.
	videoRead := c.Query("tool") == "video_read"
	if videoRead && (name != "gpt-6.3-astra" || purposes[0] != "user_data") {
		return nil, false, errors.New("video_read requires model=gpt-6.3-astra and purpose=user_data")
	}
	service.GetChannelConstraints(c).AddFilter(dto.ChannelFilter{
		Kind: dto.FilterRelayFile, RequireAstraVideoRead: videoRead,
	})
	return &ModelRequest{Model: name}, true, nil
}

// RelayFileUploadPath forwards the validated routing constraint only to New API.
// Direct providers do not accept gateway parameters or arbitrary client queries.
func RelayFileUploadPath(c *gin.Context, channelType int) string {
	const path = "/v1/files"
	if channelType == constant.ChannelTypeNewAPI && c.Request.Method == http.MethodPost {
		for _, filter := range service.GetChannelConstraints(c).Filters {
			if filter.Kind == dto.FilterRelayFile && filter.RequireAstraVideoRead {
				return path + "?model=gpt-6.3-astra&tool=video_read"
			}
		}
	}
	return path
}

func bindRelayFile(c *gin.Context, file *model.RelayFile, err error) error {
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return errRelayFileMissing
		}
		return errors.New("file lookup failed")
	}
	// A filter retains normal token model restrictions, group eligibility,
	// smart routing, and pricing on every attempt, including retries.
	service.GetChannelConstraints(c).AddFilter(dto.ChannelFilter{Kind: dto.FilterRelayFile, FileChannelID: file.ChannelID})
	c.Set(fileContextKey, file)
	return nil
}

// Large requests often contain only inline media. Scan with a small overlap
// before materializing any on-disk input for reference validation.
func mayReferenceFiles(reader io.Reader) (bool, error) {
	const overlap = len("file_id") - 1
	buf := make([]byte, 64<<10)
	head := 0
	for {
		n, err := reader.Read(buf[head:])
		chunk := buf[:head+n]
		if bytes.Contains(chunk, []byte("file_id")) || bytes.Contains(chunk, []byte(`\u`)) {
			return true, nil
		}
		if err == io.EOF {
			return false, nil
		}
		if err != nil {
			return false, err
		}
		head = copy(buf, chunk[max(0, len(chunk)-overlap):])
	}
}

// BindFileReferences inspects file inputs only. Strings in prompts and keys
// in function schemas are not resource references.
func BindFileReferences(c *gin.Context) error {
	storage, err := common.GetBodyStorage(c)
	if err != nil {
		return err
	}
	if storage.IsDisk() {
		reader, err := storage.NewReader()
		if err != nil {
			return err
		}
		defer reader.Close()
		if found, err := mayReferenceFiles(reader); err != nil || !found {
			return err
		}
	}
	raw, err := storage.Bytes()
	if err != nil {
		return err
	}
	if !bytes.Contains(raw, []byte("file_id")) && !bytes.Contains(raw, []byte(`\u`)) {
		return nil
	}
	ids := make(map[string]bool)
	var invalid bool
	collect := func(_, value gjson.Result) bool {
		if value.Type == gjson.Null {
			return true
		}
		if value.Type != gjson.String || value.Str == "" || len(value.Str) > 191 {
			invalid = true
			return false
		}
		ids[value.Str] = true
		return true
	}
	// Visit every occurrence, including escaped and repeated keys. Looking up
	// only the first matching key can disagree with the upstream JSON decoder.
	var walk func(gjson.Result, gjson.Result) bool
	walk = func(key, value gjson.Result) bool {
		switch key.Str {
		case "file_id":
			return collect(key, value)
		case "file_ids":
			if value.IsArray() {
				value.ForEach(collect)
			}
		case "variables":
			// Prompt variables can have arbitrary caller-defined names.
			value.ForEach(func(_, v gjson.Result) bool {
				return walk(gjson.Result{}, v)
			})
		case "", "input", "messages", "content", "output", "file", "tools", "container", "prompt", "image", "mask", "input_image_mask":
			if value.IsObject() || value.IsArray() {
				value.ForEach(walk)
			}
		}
		return !invalid
	}
	gjson.ParseBytes(raw).ForEach(walk)
	if invalid {
		return errors.New("invalid file references")
	}
	if len(ids) == 0 {
		return nil
	}
	file, err := model.ResolveRelayFiles(c.Request.Context(), c.GetInt("id"), c.GetInt("token_id"), slices.Collect(maps.Keys(ids)))
	return bindRelayFile(c, file, err)
}
