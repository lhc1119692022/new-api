package model

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestSplitAndNormalizeCatalogTaskTags(t *testing.T) {
	ordinary, declarations := SplitCatalogTaskTags("推荐，200K 上下文, 推荐 , 低延迟，@mr:catalog:v1=text,@mr:tasks:v1=txt")
	require.Equal(t, "推荐,200K 上下文,低延迟", ordinary)
	require.Equal(t, "@mr:catalog:v1=text,@mr:tasks:v1=txt", declarations)

	require.Equal(
		t,
		"推荐,200K 上下文,低延迟,@mr:catalog:v1=text",
		NormalizeModelTags(" 推荐 ， 200K 上下文 , , 低延迟 , @mr:catalog:v1=text "),
	)
	require.Equal(t, "@mr:catalog:v1=none", NormalizeModelTags(",，@mr:catalog:v1=none"))
	require.Equal(t, "", NormalizeModelTags(" , ， "))

	ordinaryWithVcap, declarationsWithVcap := SplitCatalogTaskTags(
		"推荐,@mr:vcap:v1=r:1080p;d:4-30,@mr:catalog:v1=video,@mr:vcap:v1=r:720p",
	)
	require.Equal(t, "推荐", ordinaryWithVcap)
	require.Equal(t, "@mr:vcap:v1=r:1080p;d:4-30,@mr:catalog:v1=video", declarationsWithVcap)
	require.True(t, HasCatalogCapabilityDeclaration("@mr:catalog:v1=video,@mr:vcap:v1=r:1080p"))
	require.False(t, HasCatalogCapabilityDeclaration("@mr:vcap:v1=r:1080p;d:4-30"))

	updatedReplace, err := applyBatchModelTagUpdate(
		"旧标签,@mr:catalog:v1=video,@mr:vcap:v1=r:1080p;d:4-30",
		"replace",
		"新标签",
		"",
		nil,
	)
	require.NoError(t, err)
	require.Equal(t, "新标签,@mr:catalog:v1=video,@mr:vcap:v1=r:1080p;d:4-30", updatedReplace)

	updatedCapAuto, err := applyBatchModelTagUpdate(
		"旧标签,@mr:catalog:v1=video,@mr:vcap:v1=r:1080p;d:4-30",
		"",
		"",
		"auto",
		nil,
	)
	require.NoError(t, err)
	require.Equal(t, "旧标签,@mr:vcap:v1=r:1080p;d:4-30", updatedCapAuto)

	ordinaryExpanded, declExpanded := SplitCatalogTaskTags(
		"高配,@mr:vcap:v1=r:360p+512p+540p+768p+2k+4k;a:3:2+2:3;d:4-16",
	)
	require.Equal(t, "高配", ordinaryExpanded)
	require.Equal(
		t,
		"@mr:vcap:v1=r:360p+512p+540p+768p+2k+4k;a:3:2+2:3;d:4-16",
		declExpanded,
	)
}

func TestCatalogLargeVideoReferenceLimits(t *testing.T) {
	const seedance = "@mr:vcap:v1=m:t2v+i2v+ref2v;r:720p+1080p+4k;ri:30;rv:10;ra:10"
	ordinary, declarations := SplitCatalogTaskTags("视频," + seedance)
	require.Equal(t, "视频", ordinary)
	require.Equal(t, seedance, declarations)
	require.True(t, isVideoConstraintDeclarationValue("ri:50"))
	require.False(t, isVideoConstraintDeclarationValue("ri:51"))
}

func TestResolveModelCapabilityCategories(t *testing.T) {
	require.Equal(
		t,
		[]string{"image", "video"},
		ResolveModelCapabilityCategories("Featured,@mr:catalog:v1=video+image", []string{"openai"}, ""),
	)
	require.Empty(
		t,
		ResolveModelCapabilityCategories("@mr:catalog:v1=none", []string{"openai"}, ""),
	)
	require.Equal(
		t,
		[]string{"text"},
		ResolveModelCapabilityCategories("@mr:tasks:v1=t2i,@mr:catalog:v1=auto", []string{"openai"}, ""),
	)
	require.Equal(
		t,
		[]string{"image", "transcription"},
		ResolveModelCapabilityCategories("@mr:tasks:v1=stt+i2i", nil, ""),
	)
	require.Empty(
		t,
		ResolveModelCapabilityCategories("@mr:tasks:v1=none", []string{"openai"}, ""),
	)
	require.Equal(
		t,
		[]string{"text", "image"},
		ResolveModelCapabilityCategories("", []string{"openai"}, `{"/v1/images/generations":{"path":"/v1/images/generations"}}`),
	)
	require.Equal(
		t,
		[]string{"video", "audio"},
		ResolveModelCapabilityCategories("", []string{"TTS"}, `["/v1/videos"]`),
	)
	require.Equal(
		t,
		[]string{"other"},
		ResolveModelCapabilityCategories("ordinary-tag", nil, ""),
	)

	cleared := &Model{Tags: "@mr:catalog:v1=none", SupportedEndpoints: []string{"openai"}}
	require.False(t, ModelMatchesCapabilityLabels(cleared, []string{"text", "other"}))
	require.True(t, ModelMatchesCapabilityLabels(cleared, nil))

	multi := &Model{Tags: "@mr:catalog:v1=image+video"}
	require.True(t, ModelMatchesCapabilityLabels(multi, []string{"video"}))
	require.True(t, ModelMatchesCapabilityLabels(multi, []string{"audio", "image"}))
	require.False(t, ModelMatchesCapabilityLabels(multi, []string{"text", "audio"}))
}
