package service

import (
	"bytes"
	"errors"
	"io"
	"maps"
	"net/http"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

func WriteMeteredMedia(ctx *gin.Context, userID int, status int, headers http.Header, body io.Reader, size int64) error {
	if ctx.Request.Method == http.MethodHead || status == http.StatusNotModified || status == http.StatusRequestedRangeNotSatisfiable {
		size = 0
	}
	if status == http.StatusRequestedRangeNotSatisfiable {
		headers.Del("Content-Length")
	}
	var chunk []byte
	if size < 0 {
		chunk = make([]byte, 256<<10)
	}
	for {
		source, reserved := body, size
		if size < 0 {
			count, err := io.ReadFull(body, chunk)
			if err != nil && err != io.EOF && err != io.ErrUnexpectedEOF {
				return err
			}
			source, reserved = bytes.NewReader(chunk[:count]), int64(count)
		}
		startedAt := time.Now()
		if reserved > 0 {
			if err := model.ReserveMediaDownload(userID, reserved, startedAt); err != nil {
				return err
			}
		}
		if !ctx.Writer.Written() {
			maps.Copy(ctx.Writer.Header(), headers)
			ctx.Status(status)
			ctx.Writer.WriteHeaderNow()
		}
		if reserved == 0 {
			return nil
		}
		written, err := io.CopyN(ctx.Writer, source, reserved)
		if written < reserved {
			return errors.Join(err, model.RefundMediaDownload(userID, reserved-written, startedAt))
		}
		if size >= 0 || reserved < int64(len(chunk)) || err != nil {
			return err
		}
	}
}
