package plugins

import (
	"context"
	"encoding/binary"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/pluginkit"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	jspluginadaptor "github.com/QuantumNous/new-api/relay/channel/task/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	holoKey      = "holo-omni"
	holoGenerate = "gemini-omni-1.2"
	holoEdit     = "gemini-omni-1.2-edit"
	holoMuse     = "muse-video-2.0-快速"
	holoMuseID   = "muse-video-2.0"
	holoPublic   = "task_gateway_12345"
	holoRemote   = "task_remote_67890"
	holoSource   = "https://cdn.example.com/source.mp4?part=1&clip=2"
	holoImage    = "https://cdn.example.com/image.png"
	holoOther    = "https://cdn.example.com/last.png"
	holoBase     = "https://gateway.dealonhorizon.us"
	holoContent  = holoBase + "/v1/videos/" + holoRemote + "/content"
)

func holoUpstream(name string) string {
	if name == holoMuse {
		return holoMuseID
	}
	return strings.TrimPrefix(name, "gemini-")
}

func holoDriver(name string, body any) map[string]any {
	return map[string]any{"model": name, "upstreamModel": holoUpstream(name), "publicTaskId": holoPublic, "baseUrl": holoBase, "apiKey": "fixture", "requestBody": body}
}

func holoDecode(t *testing.T, p *jsplugin.LoadedPlugin, name string, body map[string]any) map[string]any {
	t.Helper()
	intent, err := p.CallProtocolDecode(t.Context(), 0, "openai_video", pluginkit.ProtocolRequestContext{
		RouteRequestContext: pluginkit.RouteRequestContext{Body: body},
		Protocol:            "openai_video", Operation: "create", Model: name,
	})
	require.NoError(t, err)
	require.Equal(t, name, intent.Result["model"])
	return holoDriver(name, intent.Result["requestBody"])
}

func TestHoloOmniStandalone(t *testing.T) {
	source, err := Source(holoKey)
	require.NoError(t, err)
	registry := jsplugin.NewRegistry()
	p, err := registry.Register(source, jsplugin.Options{Key: holoKey})
	require.NoError(t, err)
	require.NoError(t, jsplugin.PreflightRoutingConflict(jsplugin.DefaultRegistry.Generation(), p))
	assert.Equal(t, []string{holoGenerate, holoEdit, holoMuse}, p.Meta.Models)
	assert.Contains(t, p.Meta.RequiredCapabilities, jsplugin.CapabilityFetchPrefix)
	assert.Equal(t, holoBase, p.Meta.BaseURL)
	require.Len(t, p.Meta.Protocols, 1)
	assert.Equal(t, "openai_video", p.Meta.Protocols[0].Name)
	g := registry.Generation()
	for _, name := range p.Meta.Models {
		require.Len(t, g.LookupEndpointCandidates("POST", "/v1/videos", name), 1)
		assert.Empty(t, g.LookupEndpointCandidates("POST", "/v1/videos/edits", name))
		remote := holoUpstream(name)
		assert.Empty(t, g.LookupEndpointCandidates("POST", "/v1/videos", remote))
		schema, _ := p.Meta.UsageForModels(remote, name)
		require.Len(t, schema, 2)
		assert.Equal(t, "second", schema["seconds"].Unit)
		resolutions := []string{"720p", "1080p", "4k"}
		if name == holoGenerate {
			resolutions = append([]string{"360p"}, resolutions...)
		} else if name == holoMuse {
			resolutions = []string{"720p"}
		}
		require.Equal(t, resolutions, schema["resolution"].Enum)
		for _, resolution := range resolutions {
			fields := map[string]any{"model": name, "prompt": "a quiet lake", "resolution": strings.ToUpper(resolution), "aspect_ratio": "9:16"}
			url := holoBase + "/v1/videos"
			seconds := 10
			if name == holoEdit {
				fields["input_video"] = holoSource
				fields["images"] = []any{holoImage, holoOther, holoImage, holoImage, holoImage}
				url += "/edits"
				seconds = 15
			}
			ctx := holoDecode(t, p, name, map[string]any{"kind": "json", "value": fields})
			require.Equal(t, name, ctx["requestBody"].(map[string]any)["model"])
			desc, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", ctx)
			require.NoError(t, err)
			assert.Equal(t, http.MethodPost, desc.Method)
			assert.Equal(t, url, desc.URL)
			assert.Equal(t, "Bearer fixture", desc.Headers["Authorization"])
			assert.Equal(t, "application/json", desc.Headers["Content-Type"])
			assert.Equal(t, holoPublic, desc.Headers["Idempotency-Key"])
			rebuilt, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", ctx)
			require.NoError(t, err)
			assert.Equal(t, desc, rebuilt)
			var wire map[string]any
			require.NoError(t, common.UnmarshalJsonStr(desc.Body.(string), &wire))
			assert.Equal(t, remote, wire["model"])
			assert.Equal(t, "9:16", wire["aspect_ratio"])
			if name == holoMuse {
				seconds = 4
				assert.Equal(t, resolution, wire["resolution"])
				assert.NotContains(t, wire, "video_resolution")
			} else {
				assert.Equal(t, resolution, wire["video_resolution"])
				assert.NotContains(t, wire, "resolution")
			}
			assert.NotContains(t, wire, "duration")
			if name == holoEdit {
				assert.Equal(t, "video_edit", desc.Action)
				assert.Equal(t, "edit", wire["mode"])
				assert.Equal(t, []any{holoSource}, wire["reference_videos"])
				assert.Equal(t, fields["images"], wire["images"])
				assert.NotContains(t, wire, "input_video")
				assert.NotContains(t, wire, "seconds")
			} else {
				if name == holoMuse {
					assert.NotContains(t, wire, "mode")
				} else {
					assert.Equal(t, "t2v", wire["mode"])
				}
				assert.EqualValues(t, seconds, wire["seconds"])
			}
			facts, err := p.CallUsage(t.Context(), "extractUsage", ctx)
			require.NoError(t, err)
			assert.Len(t, facts, 2)
			assert.EqualValues(t, seconds, facts["seconds"])
			assert.Equal(t, resolution, facts["resolution"])
			ctx["usagePurpose"] = "billing_ratios"
			ratios, err := p.CallUsage(t.Context(), "extractUsage", ctx)
			require.NoError(t, err)
			assert.Empty(t, ratios)
		}
	}
}

func TestHoloMuseMappingAndLegacyQuery(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get(holoKey)
	require.True(t, ok)
	for _, tc := range []struct{ public, upstream, body string }{
		{holoMuseID, holoMuseID, holoMuseID},
		{holoMuse, holoMuse, holoMuse},
		{holoMuse, "muse-video-2.0-v", holoMuse},
		{holoMuse, holoMuseID, holoMuseID},
	} {
		ctx := holoDriver(tc.public, map[string]any{"model": tc.body, "prompt": "boat"})
		ctx["upstreamModel"] = tc.upstream
		_, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", ctx)
		require.Error(t, err, "%+v", tc)
		_, err = p.CallUsage(t.Context(), "extractUsage", ctx)
		require.Error(t, err, "%+v", tc)
	}
	query := holoDriver(holoMuseID, nil)
	query["taskId"] = holoRemote
	query["state"] = map[string]any{"model": holoMuseID, "requestId": holoPublic, "remoteId": holoRemote, "resolution": "720p", "seconds": 4}
	desc, err := p.CallRequestDescriptor(t.Context(), "buildQueryRequest", query)
	require.NoError(t, err)
	require.Equal(t, http.MethodGet, desc.Method)
	require.Equal(t, holoBase+"/v1/videos/"+holoRemote, desc.URL)
	body := map[string]any{"id": holoRemote, "model": holoMuseID, "status": "queued"}
	poll, err := p.CallParseTaskResult(t.Context(), query, body, map[string]any{"status": 200})
	require.NoError(t, err)
	require.Equal(t, "QUEUED", poll.Status)
	for field, value := range map[string]string{"taskId": "task_other", "publicTaskId": "task_other", "model": holoMuse, "upstreamModel": "muse-video-2.0-v"} {
		original := query[field]
		query[field] = value
		_, err := p.CallRequestDescriptor(t.Context(), "buildQueryRequest", query)
		require.Error(t, err, field)
		query[field] = original
	}
}

func TestHoloMusePlaygroundDurationHints(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get(holoKey)
	require.True(t, ok)
	fields := map[string]any{"model": holoMuse, "prompt": "boat", "duration": 4, "resolution": "720p", "aspect_ratio": "16:9",
		"generate_audio": true, "reference_videos": []any{holoSource}, "reference_video_durations": []any{20}}
	ctx := holoDecode(t, p, holoMuse, map[string]any{"kind": "json", "value": fields})
	desc, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", ctx)
	require.NoError(t, err)
	assert.NotContains(t, desc.Body, "reference_video_durations")
	facts, err := p.CallUsage(t.Context(), "extractUsage", ctx)
	require.NoError(t, err)
	assert.EqualValues(t, 4, facts["seconds"])
}

func TestHoloOmniModes(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get(holoKey)
	require.True(t, ok)
	for _, tc := range []struct {
		fields map[string]any
		mode   string
		images []any
	}{
		{map[string]any{"seconds": "3", "images": []any{holoImage}}, "i2v", []any{holoImage}},
		{map[string]any{"input_reference": map[string]any{"image_url": holoImage}}, "i2v", []any{holoImage}},
		{map[string]any{"first_frame_url": holoImage, "last_frame_url": holoOther}, "i2v_fl", []any{holoImage, holoOther}},
		{map[string]any{"mode": "i2v_fl", "images": []any{holoOther, holoImage}, "duration": 10}, "i2v_fl", []any{holoOther, holoImage}},
		{map[string]any{"mode": "r2v", "images": []any{holoImage}}, "r2v", []any{holoImage}},
		{map[string]any{"seconds": 15, "images": []any{holoImage, holoOther}}, "r2v", []any{holoImage, holoOther}},
		{map[string]any{"images": []any{holoImage, holoOther, holoImage, holoImage, holoImage, holoOther, holoImage}}, "r2v", []any{holoImage, holoOther, holoImage, holoImage, holoImage, holoOther, holoImage}},
	} {
		tc.fields["prompt"] = "boat"
		ctx := holoDecode(t, p, holoGenerate, map[string]any{"kind": "json", "value": tc.fields})
		desc, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", ctx)
		require.NoError(t, err)
		var wire map[string]any
		require.NoError(t, common.UnmarshalJsonStr(desc.Body.(string), &wire))
		assert.Equal(t, tc.mode, wire["mode"])
		assert.Equal(t, tc.images, wire["images"])
		assert.Equal(t, "720p", wire["video_resolution"])
		assert.Equal(t, "16:9", wire["aspect_ratio"])
	}
	fields := map[string]any{"prompt": []any{"boat"}, "size": []any{"1080x1920"}, "reference_videos": []any{holoSource}, "images": []any{holoImage}}
	ctx := holoDecode(t, p, holoEdit, map[string]any{"kind": "multipart", "fields": fields})
	desc, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", ctx)
	require.NoError(t, err)
	assert.JSONEq(t, `{"model":"omni-1.2-edit","prompt":"boat","video_resolution":"1080p","aspect_ratio":"9:16","mode":"edit","reference_videos":["`+holoSource+`"],"images":["`+holoImage+`"]}`, desc.Body.(string))
	_, err = p.Engine.CallPath(t.Context(), "protocols", []string{"openai_video", "decodeRequest"}, map[string]any{
		"model": holoEdit, "body": map[string]any{"kind": "multipart", "fields": fields, "files": []any{map[string]any{"field": "input_video"}}},
	})
	require.Error(t, err)
}

func TestHoloOmniRejectsUnmeteredRequests(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get(holoKey)
	require.True(t, ok)
	for _, tc := range []struct {
		name   string
		fields map[string]any
	}{
		{holoEdit, map[string]any{}},
		{holoEdit, map[string]any{"reference_videos": []any{}}},
		{holoEdit, map[string]any{"reference_videos": holoSource}},
		{holoEdit, map[string]any{"reference_videos": []any{holoSource, holoSource}}},
		{holoEdit, map[string]any{"reference_videos": []any{holoSource}, "input_video": holoSource}},
		{holoEdit, map[string]any{"input_video": []any{holoSource}}},
		{holoEdit, map[string]any{"input_video": holoSource, "video_resolution": "360p"}},
		{holoEdit, map[string]any{"input_video": holoSource, "images": []any{holoImage, holoImage, holoImage, holoImage, holoImage, holoImage}}},
		{holoEdit, map[string]any{"input_video": holoSource, "mode": "t2v"}},
		{holoEdit, map[string]any{"input_video": "https://127.0.0.1/test.mp4"}},
		{holoEdit, map[string]any{"input_video": "https://user@cdn.example.com/test.mp4"}},
		{holoEdit, map[string]any{"input_video": "http://cdn.example.com/test.mp4"}},
		{holoEdit, map[string]any{"input_video": "https://cdn.example.com/test.webm?name=test.mp4"}},
		{holoEdit, map[string]any{"input_video": holoSource, "seconds": nil}},
		{holoEdit, map[string]any{"input_video": holoSource, "duration": "3"}},
		{holoEdit, map[string]any{"input_video": holoSource, "video_seconds": 4}},
		{holoEdit, map[string]any{"input_video": holoSource, "videoSeconds": 3}},
		{holoEdit, map[string]any{"input_video": holoSource, "reference_video_durations": []any{3}}},
		{holoEdit, map[string]any{"input_video": holoSource, "verifiedVideoDurations": []any{3}}},
		{holoGenerate, map[string]any{"reference_videos": []any{holoSource}}},
		{holoGenerate, map[string]any{"input_video": holoSource}},
		{holoGenerate, map[string]any{"mode": "edit"}},
		{holoGenerate, map[string]any{"mode": "r2v"}},
		{holoGenerate, map[string]any{"mode": "i2v", "images": []any{holoImage, holoOther}}},
		{holoGenerate, map[string]any{"mode": "i2v_fl", "images": []any{holoImage, holoOther}, "seconds": 11}},
		{holoGenerate, map[string]any{"mode": "t2v", "images": []any{holoImage}}},
		{holoGenerate, map[string]any{"images": []any{holoImage, holoOther, holoImage, holoImage, holoImage, holoImage, holoImage, holoImage}}},
		{holoGenerate, map[string]any{"images": []any{"data:image/png;base64,abc"}}},
		{holoGenerate, map[string]any{"last_frame_url": holoImage}},
		{holoGenerate, map[string]any{"seconds": 2}},
		{holoGenerate, map[string]any{"seconds": 16}},
		{holoGenerate, map[string]any{"seconds": 4.5}},
		{holoGenerate, map[string]any{"seconds": "4", "duration": 5}},
		{holoGenerate, map[string]any{"resolution": "720p", "video_resolution": "4k"}},
		{holoGenerate, map[string]any{"resolution": "1080p", "size": "1280x720"}},
		{holoGenerate, map[string]any{"aspect_ratio": "1:1"}},
		{holoGenerate, map[string]any{"model": "omni-1.2"}},
		{holoGenerate, map[string]any{"metadata": map[string]any{"seconds": 4}}},
		{holoMuse, map[string]any{"seconds": 3}},
		{holoMuse, map[string]any{"seconds": 31}},
		{holoMuse, map[string]any{"resolution": "1080p"}},
		{holoMuse, map[string]any{"generate_audio": "false"}},
		{holoMuse, map[string]any{"last_frame": holoOther}},
		{holoMuse, map[string]any{"first_frame": holoImage, "reference_images": []any{holoOther}}},
		{holoMuse, map[string]any{"images": []any{holoImage}, "reference_images": []any{holoOther}}},
		{holoMuse, map[string]any{"reference_videos": []any{holoSource}, "reference_video_durations": []any{31}}},
		{holoMuse, map[string]any{"reference_videos": []any{holoSource}, "reference_video_durations": []any{0}}},
		{holoMuse, map[string]any{"reference_videos": []any{holoSource}, "reference_video_durations": []any{2, 3}}},
		{holoMuse, map[string]any{"reference_video_durations": []any{2}}},
		{holoMuse, map[string]any{"reference_videos": []any{holoSource, holoSource, holoSource, holoSource, holoSource, holoSource}}},
		{holoMuse, map[string]any{"audios": []any{"http://cdn.example.com/sound.mp3"}}},
	} {
		tc.fields["prompt"] = "boat"
		ctx := holoDriver(tc.name, tc.fields)
		_, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", ctx)
		assert.Error(t, err, "%s accepted %v", tc.name, tc.fields)
		_, err = p.CallUsage(t.Context(), "extractUsage", ctx)
		assert.Error(t, err, "%s billed %v", tc.name, tc.fields)
	}
	for field, value := range map[string]any{"upstreamModel": "omni-1.2-edit", "publicTaskId": "../other", "baseUrl": "https://unrelated.example.com"} {
		ctx := holoDriver(holoGenerate, map[string]any{"prompt": "lake"})
		ctx[field] = value
		_, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", ctx)
		assert.Error(t, err, field)
	}
}

func holoQuery(t *testing.T, p *jsplugin.LoadedPlugin, name string) map[string]any {
	t.Helper()
	fields := map[string]any{"prompt": "boat", "resolution": "1080p"}
	if name == holoMuse {
		fields["resolution"] = "720p"
		fields["seconds"] = 30
	} else if name == holoEdit {
		fields["input_video"] = holoSource
	} else {
		fields["seconds"] = 8
	}
	ctx := holoDriver(name, fields)
	submitted, err := p.CallParseSubmitResponse(t.Context(), ctx, pluginkit.SubmitResponse{StatusCode: 202, Body: map[string]any{
		"object": "video", "id": holoRemote, "model": holoUpstream(name), "status": "completed", "url": "https://temporary.example.com/private.mp4",
	}})
	require.NoError(t, err)
	require.Nil(t, submitted.Immediate)
	require.Equal(t, holoRemote, submitted.TaskID)
	assert.NotContains(t, string(submitted.State), "temporary.example.com")
	assert.NotContains(t, string(submitted.State), holoSource)
	var state map[string]any
	require.NoError(t, common.Unmarshal(submitted.State, &state))
	require.Equal(t, name, state["model"])
	query := holoDriver(name, nil)
	query["taskId"], query["state"] = submitted.TaskID, state
	return query
}

func TestHoloOmniResume(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get(holoKey)
	require.True(t, ok)
	for _, response := range []any{
		"no response", map[string]any{"id": "../bad"}, map[string]any{"id": holoRemote, "status": "failed", "error": "private"},
		map[string]any{"id": holoRemote, "model": "omni-1.2-edit"}, map[string]any{"id": holoRemote, "task_id": "task_other"},
	} {
		result, err := p.CallParseSubmitResponse(t.Context(), holoDriver(holoGenerate, map[string]any{"prompt": "boat"}), pluginkit.SubmitResponse{StatusCode: 200, Body: response})
		require.NoError(t, err)
		require.NotNil(t, result.Immediate)
		require.Equal(t, "FAILURE", result.Immediate.Status)
		assert.NotContains(t, result.Immediate.Reason, "private")
	}
	query := holoQuery(t, p, holoEdit)
	for _, tc := range []struct {
		body   map[string]any
		status string
	}{
		{map[string]any{"id": holoRemote, "status": "queued"}, "QUEUED"},
		{map[string]any{"id": holoRemote, "status": "processing", "progress": 30}, "IN_PROGRESS"},
		{map[string]any{"id": holoRemote, "status": "failed", "error": "private"}, "FAILURE"},
		{map[string]any{"id": holoRemote, "status": "completed", "error": "private"}, "IN_PROGRESS"},
		{map[string]any{"id": holoRemote, "status": "completed", "model": "omni-1.2"}, "UNKNOWN"},
		{map[string]any{"id": "task_other", "status": "completed"}, "UNKNOWN"},
		{map[string]any{"id": holoRemote, "status": "unknown"}, "UNKNOWN"},
	} {
		desc, err := p.CallRequestDescriptor(t.Context(), "buildQueryRequest", query)
		require.NoError(t, err)
		assert.Equal(t, http.MethodGet, desc.Method)
		assert.Equal(t, holoBase+"/v1/videos/"+holoRemote, desc.URL)
		assert.Equal(t, "Bearer fixture", desc.Headers["Authorization"])
		result, err := p.CallParseTaskResult(t.Context(), query, tc.body, map[string]any{"status": 200})
		require.NoError(t, err)
		assert.Equal(t, tc.status, result.Status)
		assert.NotContains(t, result.Reason, "private")
	}
	query["taskId"] = "task_other"
	_, err := p.CallRequestDescriptor(t.Context(), "buildQueryRequest", query)
	require.Error(t, err)
}

// 构造内存中的 ISO BMFF 盒，覆盖文件头/尾元数据及两个版本的时间字段。
func holoBox(kind string, payload []byte) []byte {
	box := make([]byte, len(payload)+8)
	binary.BigEndian.PutUint32(box, uint32(len(box)))
	copy(box[4:], kind)
	copy(box[8:], payload)
	return box
}

func holoMovie(version byte, ticks uint64, scale uint32, tail bool) []byte {
	header := make([]byte, 112)
	header[0] = version
	if version == 0 {
		binary.BigEndian.PutUint32(header[12:], scale)
		binary.BigEndian.PutUint32(header[16:], uint32(ticks))
	} else {
		binary.BigEndian.PutUint32(header[20:], scale)
		binary.BigEndian.PutUint64(header[24:], ticks)
	}
	ftyp := holoBox("ftyp", []byte("isom0000isommp42"))
	moov := holoBox("moov", holoBox("mvhd", header))
	if tail {
		return append(append(ftyp, holoBox("mdat", make([]byte, 90000))...), moov...)
	}
	return append(append(ftyp, moov...), holoBox("mdat", make([]byte, 200))...)
}

func TestHoloOmniDeliveryAndCompletionUsage(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get(holoKey)
	require.True(t, ok)
	for _, tc := range []struct {
		name    string
		media   []byte
		seconds int
		reads   int
	}{
		{holoEdit, holoMovie(0, 4000, 1000, false), 4, 1},
		{holoEdit, holoMovie(1, 4010, 1000, true), 5, 2},
		{holoEdit, holoMovie(1, 15001, 1000, false), 16, 1},
		{holoEdit, holoMovie(1, 16001, 1000, false), 17, 1},
		{holoGenerate, holoMovie(0, 4001, 1000, false), 8, 1},
		{holoMuse, holoMovie(0, 30004, 1000, false), 30, 1},
	} {
		query := holoQuery(t, p, tc.name)
		calls := 0
		fetch := pluginkit.WithFetcher(t.Context(), func(_ context.Context, req pluginkit.FetchRequest) (pluginkit.FetchResponse, error) {
			calls++
			assert.Equal(t, http.MethodGet, req.Method)
			assert.Equal(t, holoContent, req.URL)
			assert.Equal(t, "Bearer fixture", req.Headers["Authorization"])
			var start, end int
			_, err := fmt.Sscanf(req.Headers["Range"], "bytes=%d-%d", &start, &end)
			if !assert.NoError(t, err) || !assert.Less(t, start, len(tc.media)) {
				return pluginkit.FetchResponse{Status: 416}, nil
			}
			end = min(end, len(tc.media)-1)
			headers := map[string]string{"Content-Type": "video/mp4", "Content-Range": fmt.Sprintf("bytes %d-%d/%d", start, end, len(tc.media))}
			return pluginkit.FetchResponse{Status: 206, Headers: headers, Body: tc.media[start : end+1]}, nil
		})
		body := map[string]any{"id": holoRemote, "status": "completed", "seconds": 1, "duration": 1, "video_resolution": "4k", "url": "https://temporary.example.com/private.mp4"}
		poll, err := p.CallParseTaskResult(fetch, query, body, map[string]any{"status": 200})
		require.NoError(t, err)
		require.Equal(t, tc.reads, calls)
		require.Equal(t, "SUCCESS", poll.Status)
		assert.Empty(t, poll.URL)
		assert.Empty(t, poll.RemoteURL)
		assert.NotContains(t, string(poll.State), "temporary.example.com")
		// 使用宿主真正的 TaskInfo 编码，避免把上一轮 ctx.state 误当成同轮的成片用量。
		encoded, err := common.Marshal(relaycommon.TaskInfo{Status: poll.Status, PluginState: poll.State})
		require.NoError(t, err)
		var result map[string]any
		require.NoError(t, common.Unmarshal(encoded, &result))
		facts, err := p.CallUsage(t.Context(), "extractUsageOnComplete", query, result, body)
		require.NoError(t, err)
		require.Len(t, facts, 2)
		assert.EqualValues(t, tc.seconds, facts["seconds"])
		if tc.name == holoMuse {
			assert.Equal(t, "720p", facts["resolution"])
		} else {
			assert.Equal(t, "1080p", facts["resolution"])
		}
		a := jspluginadaptor.New(p)
		a.Init(&relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelType: constant.ChannelTypeTaskPlugin, ChannelBaseUrl: holoBase, ApiKey: "fixture"}})
		task := &model.Task{TaskID: holoPublic, Status: model.TaskStatusSuccess,
			Properties:  model.Properties{OriginModelName: tc.name, UpstreamModelName: holoUpstream(tc.name)},
			PrivateData: model.TaskPrivateData{UpstreamTaskID: holoRemote, PluginState: poll.State},
		}
		task.Data, err = common.Marshal(body)
		require.NoError(t, err)
		artifacts, err := a.ListArtifacts(task)
		require.NoError(t, err)
		require.Len(t, artifacts, 1)
		assert.Equal(t, "video", artifacts[0].Key)
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			desc, err := a.BuildContentRequest(t.Context(), task, "video", relaychannel.TaskArtifactClientRequest{Method: method})
			require.NoError(t, err)
			assert.Equal(t, method, desc.Method)
			assert.Equal(t, holoContent, desc.URL)
			assert.Equal(t, "Bearer fixture", desc.Headers["Authorization"])
		}
		public, err := a.ConvertToOpenAIVideo(task)
		require.NoError(t, err)
		assert.Contains(t, string(public), "/v1/videos/"+holoPublic+"/content")
		assert.Contains(t, string(public), tc.name)
		for _, hidden := range []string{holoRemote, holoKey, holoBase, "temporary.example.com", "fixture"} {
			assert.NotContains(t, string(public), hidden)
		}
		task.PrivateData.UpstreamTaskID = "task_other"
		_, err = a.BuildContentRequest(t.Context(), task, "video", relaychannel.TaskArtifactClientRequest{Method: http.MethodGet})
		require.Error(t, err)
		task.Status = model.TaskStatusFailure
		task.FailReason = "private error"
		public, err = a.ConvertToOpenAIVideo(task)
		require.NoError(t, err)
		assert.NotContains(t, string(public), "private error")
		assert.NotContains(t, string(public), "/content")
	}
}

func TestHoloMuseProxyIgnoresRange(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get(holoKey)
	require.True(t, ok)
	query := holoQuery(t, p, holoMuse)
	body := map[string]any{"id": holoRemote, "status": "completed"}
	for _, tc := range []struct {
		size   string
		status int
		valid  bool
		want   string
	}{
		{"5200000", 200, true, "SUCCESS"},
		{"", 200, true, "SUCCESS"},
		{"5200000", 200, false, "IN_PROGRESS"},
		{"5200000", 206, true, "IN_PROGRESS"},
		{"128", 200, true, "IN_PROGRESS"},
	} {
		fetch := pluginkit.WithFetcher(t.Context(), func(_ context.Context, req pluginkit.FetchRequest) (pluginkit.FetchResponse, error) {
			assert.Equal(t, holoContent, req.URL)
			assert.EqualValues(t, 65536, req.ResponseBodyLimit())
			data := make([]byte, req.ResponseBodyLimit()+1)
			if tc.valid {
				copy(data, holoMovie(0, 30000, 1000, false))
			}
			return pluginkit.FetchResponse{Status: tc.status, Headers: map[string]string{"Content-Type": "video/mp4", "Content-Length": tc.size}, Body: data}, nil
		})
		poll, err := p.CallParseTaskResult(fetch, query, body, map[string]any{"status": 200})
		require.NoError(t, err)
		require.Equal(t, tc.want, poll.Status)
	}
}

func TestHoloOmniUnverifiedEditKeepsPolling(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get(holoKey)
	require.True(t, ok)
	query := holoQuery(t, p, holoEdit)
	body := map[string]any{"id": holoRemote, "status": "completed", "seconds": 4, "duration": 4, "usage": map[string]any{"seconds": 4}}
	for _, res := range []pluginkit.FetchResponse{
		{Status: 302, Headers: map[string]string{"Location": "https://unlisted.example.com/movie.mp4"}},
		{Status: 503},
		{Status: 200, Headers: map[string]string{"Content-Type": "application/json"}, Body: holoMovie(0, 4000, 1000, false)},
		{Status: 200, Headers: map[string]string{"Content-Type": "video/mp4"}, Body: []byte(`{"error":"not ready"}`)},
		{Status: 206, Headers: map[string]string{"Content-Type": "video/mp4", "Content-Range": "bytes 512-1023/1200000"}, Body: holoMovie(0, 4000, 1000, false)},
		{Status: 200, Headers: map[string]string{"Content-Type": "video/mp4"}, Body: holoMovie(2, 4000, 1000, false)},
		{Status: 200, Headers: map[string]string{"Content-Type": "video/mp4"}, Body: holoMovie(0, 4000, 0, false)},
		{Status: 200, Headers: map[string]string{"Content-Type": "video/mp4"}, Body: holoMovie(1, 3600001, 1000, false)},
		{Status: 200, Headers: map[string]string{"Content-Type": "video/mp4"}, Body: holoMovie(1, 0, 1000, true)[:100]},
		{Status: 200, Headers: map[string]string{"Content-Type": "video/mp4"}, Body: holoMovie(1, 4000, 1000, false)[:160]},
	} {
		fetch := pluginkit.WithFetcher(t.Context(), func(_ context.Context, req pluginkit.FetchRequest) (pluginkit.FetchResponse, error) {
			assert.Equal(t, holoContent, req.URL)
			return res, nil
		})
		poll, err := p.CallParseTaskResult(fetch, query, body, map[string]any{"status": 200})
		require.NoError(t, err)
		require.Equal(t, "IN_PROGRESS", poll.Status)
		assert.Empty(t, poll.State)
		facts, err := p.CallUsage(t.Context(), "extractUsageOnComplete", query, map[string]any{"status": "SUCCESS", "plugin_state": query["state"]}, body)
		require.NoError(t, err)
		assert.Empty(t, facts)
	}
}

func TestHoloOmniRenewRedirectWithoutCredential(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get(holoKey)
	require.True(t, ok)
	query := holoQuery(t, p, holoGenerate)
	calls := 0
	fetch := pluginkit.WithFetcher(t.Context(), func(_ context.Context, req pluginkit.FetchRequest) (pluginkit.FetchResponse, error) {
		calls++
		assert.Equal(t, holoContent, req.URL)
		assert.Equal(t, "Bearer fixture", req.Headers["Authorization"])
		return pluginkit.FetchResponse{Status: http.StatusFound, Headers: map[string]string{"Location": fmt.Sprintf("https://cdn.example.com/clip.mp4?part=%d", calls)}}, nil
	})
	poll, err := p.CallParseTaskResult(fetch, query, map[string]any{"id": holoRemote, "status": "completed"}, map[string]any{"status": 200})
	require.NoError(t, err)
	require.Equal(t, "SUCCESS", poll.Status)
	assert.NotContains(t, string(poll.State), "cdn.example.com")
	var state map[string]any
	require.NoError(t, common.Unmarshal(poll.State, &state))
	content := map[string]any{"taskId": holoPublic, "upstreamTaskId": holoRemote, "baseUrl": holoBase, "apiKey": "fixture", "artifactKey": "video",
		"status": poll.Status, "state": state, "clientRequest": map[string]any{"method": http.MethodGet}}
	desc, err := p.CallRequestDescriptor(fetch, "buildContentRequest", content)
	require.NoError(t, err)
	assert.True(t, desc.Credentialless)
	assert.Empty(t, desc.Headers)
	assert.Equal(t, "https://cdn.example.com/clip.mp4?part=2", desc.URL)
	assert.Equal(t, 2, calls)
}
