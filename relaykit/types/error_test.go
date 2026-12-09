package types

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestNewAPIErrorToClaudeErrorPreservesOpenAITypeWhenCodeIsNil(t *testing.T) {
	apiErr := WithOpenAIError(OpenAIError{
		Message: "messages.1.content.0: Invalid `signature` in `thinking` block",
		Type:    "invalid_request_error",
		Code:    nil,
	}, http.StatusBadRequest)

	claudeErr := apiErr.ToClaudeError()
	assert.Equal(t, "invalid_request_error", claudeErr.Type)
	assert.Contains(t, claudeErr.Message, "Invalid `signature`")

	fallbackErr := WithOpenAIError(OpenAIError{
		Message: "bad request",
		Type:    "",
		Code:    nil,
	}, http.StatusBadRequest)
	assert.Equal(t, "upstream_error", fallbackErr.ToClaudeError().Type)

	rawNilErr := &NewAPIError{
		RelayError: OpenAIError{Message: "bad request", Type: "", Code: nil},
		errorType:  ErrorTypeOpenAIError,
		StatusCode: http.StatusBadRequest,
	}
	assert.Equal(t, "invalid_request_error", rawNilErr.ToClaudeError().Type)
}
