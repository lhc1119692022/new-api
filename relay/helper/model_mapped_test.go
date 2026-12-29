package helper

import (
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestImageDirectTransferStillRequiresWireRewrite(t *testing.T) {
	const name = "seedream-5.0-pro-官转"
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	info := &relaycommon.RelayInfo{OriginModelName: name, ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: name, ChannelSetting: dto.ChannelSettings{PassThroughBodyEnabled: true}}}
	request := &dto.ImageRequest{Model: name, Size: "2048x2048"}
	require.NoError(t, ModelMappedHelper(c, info, request))
	require.Equal(t, name, request.Model)
	require.False(t, info.IsModelMapped)
	require.False(t, info.PassThroughBody(), "the provider expects resolution even when the public and upstream IDs match")
}

func TestImageMappedProductRequiresWireRewrite(t *testing.T) {
	for _, passthrough := range []bool{false, true} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Set("model_mapping", `{"seedream-5-5-官转":"seedream-5.5-官转"}`)
		info := &relaycommon.RelayInfo{OriginModelName: "seedream-5-5-官转", ChannelMeta: &relaycommon.ChannelMeta{ChannelSetting: dto.ChannelSettings{PassThroughBodyEnabled: passthrough}}}
		request := &dto.ImageRequest{Model: info.OriginModelName, Size: "2816x1584"}
		require.NoError(t, ModelMappedHelper(c, info, request))
		require.Equal(t, "seedream-5.5-官转", request.Model)
		require.False(t, info.PassThroughBody(), "the raw body still contains the public ID")
	}
}

func TestModelMappedHelperMatchesCatalog(t *testing.T) {
	const id = "qwen3-max@thinking:on@temperature:0.2"
	for _, tc := range []struct {
		name    string
		mapping map[string]string
		want    string
		cycle   bool
	}{
		{"exact", map[string]string{id: "a", "qwen3-max": "b"}, "a", false},
		{"base", map[string]string{"qwen3-max": "b"}, "b", false},
		{"next hop", map[string]string{id: "alias@thinking:on", "alias": "b"}, "b", false},
		{"explicit empty", map[string]string{id: "", "qwen3-max": "b"}, "b", false},
		{"self", map[string]string{id: id}, id, false},
		{"tail self", map[string]string{id: "b", "b": "b"}, "b", false},
		{"cycle through base", map[string]string{"qwen3-max": "b", "b": id}, "", true},
		{"unmapped", map[string]string{"unrelated": "x"}, id, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw, err := common.Marshal(tc.mapping)
			require.NoError(t, err)
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Set("model_mapping", string(raw))
			info := &relaycommon.RelayInfo{OriginModelName: id, ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: id}}
			request := &dto.ImageRequest{Model: id}
			err = ModelMappedHelper(c, info, request)
			tail, cycle := model.FollowChannelModelMapping(tc.mapping, id)
			if tc.cycle {
				require.ErrorContains(t, err, "model_mapping_contains_cycle")
				require.True(t, cycle)
				return
			}
			require.NoError(t, err)
			require.False(t, cycle)
			require.Equal(t, tc.want, request.Model)
			require.Equal(t, info.UpstreamModelName, tail)
			require.Equal(t, id, info.OriginModelName)
			require.Equal(t, tc.want != id, info.IsModelMapped)
		})
	}
}
