package common

import (
	"io"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestPromptCacheFieldsPreserveStorageAndBoundWork(t *testing.T) {
	prev := common.GetDiskCacheConfig()
	t.Cleanup(func() { common.SetDiskCacheConfig(prev) })
	common.SetDiskCacheConfig(common.DiskCacheConfig{Enabled: true, ThresholdMB: 0, MaxSizeMB: 16, Path: t.TempDir()})
	for _, n := range []int{20000, promptCacheDiffLimit} {
		input := `{"input":"` + strings.Repeat("a", n) + `","metadata":null,"prompt_cache_key":"sample"}`
		storage, err := common.CreateBodyStorage([]byte(input))
		require.NoError(t, err)
		require.True(t, storage.IsDisk())
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Set(common.KeyBodyStorage, storage)
		_, err = storage.Seek(3, io.SeekStart)
		require.NoError(t, err)
		info := &RelayInfo{ChannelMeta: &ChannelMeta{ChannelType: constant.ChannelTypeOpenAI}, RelayFormat: types.RelayFormatOpenAIResponses}
		info.ObserveRawPromptCache(storage)
		require.NotNil(t, info.PromptCache)
		require.Equal(t, "client", info.PromptCache.Source)
		final := []byte(`{"input":"new","prompt_cache_key":"sample"}`)
		info.ObservePromptCacheFields(c, final)
		if n < promptCacheDiffLimit {
			require.Equal(t, []string{"input", "metadata"}, info.PromptCache.ChangedFields)
		} else {
			require.Empty(t, info.PromptCache.ChangedFields)
		}
		offset, err := storage.Seek(0, io.SeekCurrent)
		require.NoError(t, err)
		require.EqualValues(t, 3, offset)
		require.NoError(t, storage.Close())
		info.ObservePromptCacheFields(c, final)
		require.Empty(t, info.PromptCache.ChangedFields)
		require.Equal(t, "client", info.PromptCache.Source)
		info.PromptCache = nil
		info.ObserveRawPromptCache(storage)
		require.Nil(t, info.PromptCache)
	}
}
