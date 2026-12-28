package providerplugin

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/iotest"

	"github.com/QuantumNous/new-api/pkg/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestImageChainReadFailureDoesNotResubmit(t *testing.T) {
	for _, tc := range []struct {
		path   string
		status int
		first  bool
		action string
	}{
		{"/v1/images/generations", 202, true, "stop"},
		{"/v1/images/generations", 200, false, "stop"},
		{"/v1/images/edits", 503, false, "stop"},
		{"/v1/images/generations", 503, true, "retry"},
		{"/v1/chat/completions", 200, true, "retry"},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, tc.path, nil)
		resp := &http.Response{StatusCode: tc.status, Body: io.NopCloser(iotest.ErrReader(io.ErrUnexpectedEOF))}
		_, err := (&Adaptor{}).readStep(c, &relaycommon.RelayInfo{}, resp, jsplugin.ConvertedRequest{}, nil, tc.first)
		require.Error(t, err)
		apiErr := types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError)
		require.Equal(t, tc.action, service.DecideRelayRetry(c, apiErr, 2).Action, tc)
	}
}
