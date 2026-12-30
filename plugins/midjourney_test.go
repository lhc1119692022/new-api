package plugins

import (
	"net/http"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/stretchr/testify/require"
)

func TestMidjourneyFast(t *testing.T) {
	p := loadBuiltinPluginForStageTest(t, "yy-mj-fast")
	ctx := t.Context()
	for model, version := range map[string]string{"midjourney-v8.2": "8.2", "midjourney-v9": "9"} {
		in := jsplugin.ConvertInput{Model: model, Body: []byte(`{"prompt":"blue boat","aspect_ratio":"3:2","n":1,"images":["data:image/png;base64,QQ=="],"stylize":0}`)}
		req, err := p.CallConvertRequest(ctx, jsplugin.HookContext{}, in)
		require.NoError(t, err)
		require.Equal(t, "/v1/images/generations/async", req.Path)
		require.JSONEq(t, `{"model":"Midjourney","version":"`+version+`","mode":"fast","prompt":"blue boat --ar 3:2 --s 0","n":1,"image":["data:image/png;base64,QQ=="]}`, string(req.Body))
		hook := jsplugin.HookContext{State: req.State}
		next, failure, err := p.CallConvertResponse(ctx, hook, 202, nil, []byte(`{"task_id":"task_42","status":"processing"}`))
		require.NoError(t, err)
		require.Nil(t, failure)
		require.NotNil(t, next.Next)
		require.Equal(t, "/v1/images/tasks/task_42", next.Next.Path)
		hook.State = next.State
		query, failure, err := p.CallConvertResponse(ctx, hook, 503, nil, []byte(`{"error":{"message":"busy"}}`))
		require.NoError(t, err)
		require.Nil(t, failure)
		require.NotNil(t, query.Next)
		require.Equal(t, next.Next.Path, query.Next.Path)
		require.Equal(t, "GET", query.Next.Method)
		result := []byte(`{"task_id":"task_42","status":"completed","result":{"task_id":"task_42","buttons":["variation1"],"data":[{"url":"https://cdn.test/grid"},{"url":"https://cdn.test/1"},{"url":"https://cdn.test/2"},{"url":"https://cdn.test/3"},{"url":"https://cdn.test/4"}]}}`)
		out, failure, err := p.CallConvertResponse(ctx, hook, 200, nil, result)
		require.NoError(t, err)
		require.Nil(t, failure)
		var reply struct {
			Data    []map[string]string `json:"data"`
			Buttons []string            `json:"buttons"`
		}
		require.NoError(t, common.Unmarshal(out.Body, &reply))
		require.Len(t, reply.Data, 4)
		require.Equal(t, "https://cdn.test/1", reply.Data[0]["url"])
		require.Equal(t, version == "8.2", len(reply.Buttons) > 0)
		for _, bad := range []string{`{"status":"completed","result":{"data":[{"url":"https://cdn.test/grid"}]}}`, `{"task_id":"other","status":"processing"}`, `{"status":"failed"}`} {
			failed, _, err := p.CallConvertResponse(ctx, hook, 200, nil, []byte(bad))
			require.NoError(t, err)
			require.Contains(t, string(failed.Body), `"safe_to_retry":false`)
			require.Nil(t, failed.Next)
		}
	}
	follow := jsplugin.ConvertInput{Model: "midjourney-v8.2", Body: []byte(`{"task_id":"yy82_task_42","operation":"upscale","index":2}`)}
	req, err := p.CallConvertRequest(ctx, jsplugin.HookContext{}, follow)
	require.NoError(t, err)
	require.JSONEq(t, `{"model":"Midjourney","task_id":"task_42","button":"upsample2"}`, string(req.Body))
	follow.Model = "midjourney-v9"
	_, err = p.CallConvertRequest(ctx, jsplugin.HookContext{}, follow)
	require.Error(t, err)
}

func TestOrbisFour(t *testing.T) {
	p := loadBuiltinPluginForStageTest(t, "orbis-mj-four")
	ctx := t.Context()
	in := jsplugin.ConvertInput{Model: "midjourney-v8.2", Body: []byte(`{"prompt":"boat","aspect_ratio":"4:3","image":["https://cdn.test/ref"]}`)}
	req, err := p.CallConvertRequest(ctx, jsplugin.HookContext{}, in)
	require.NoError(t, err)
	require.Equal(t, "/v1/images/generations", req.Path)
	require.JSONEq(t, `{"model":"midjourney-v8.2","n":1,"prompt":"boat --ar 4:3","image":"https://cdn.test/ref"}`, string(req.Body))
	// The public product ID changes; neither the vendor model nor the
	// ambiguous-receipt protection changes with it.
	in.Model = "midjourney-v8.2-特惠"
	in.Body = []byte(`{"model":"midjourney-v8.2-特惠","prompt":"boat","size":"16:9","image":"https://cdn.test/ref"}`)
	limited, err := p.CallConvertRequest(ctx, jsplugin.HookContext{}, in)
	require.NoError(t, err)
	require.JSONEq(t, `{"model":"midjourney-v8.2","n":1,"prompt":"boat","size":"16:9","image":"https://cdn.test/ref"}`, string(limited.Body))
	for _, bad := range []string{`{"prompt":"boat","n":4}`, `{"prompt":"boat","task_id":"yy82_1"}`, `{"prompt":"boat","images":["https://cdn.test/a","https://cdn.test/b"]}`, `{"prompt":"` + strings.Repeat("船", 1024) + `","size":"4:3"}`} {
		in.Body = []byte(bad)
		_, err := p.CallConvertRequest(ctx, jsplugin.HookContext{}, in)
		require.Error(t, err)
	}
	ok := `{"data":[{"url":"https://cdn.test/1"},{"url":"https://cdn.test/2"},{"url":"https://cdn.test/3"},{"url":"https://cdn.test/4"}]}`
	for _, tc := range []struct {
		status int
		body   string
		passed bool
	}{{200, ok, true}, {200, strings.Replace(ok, "/4", "/1", 1), false}, {200, `{}`, false}, {202, `{"id":"queued"}`, false}, {502, "gateway", false}, {504, "timeout", false}} {
		out, failure, err := p.CallConvertResponse(ctx, jsplugin.HookContext{}, tc.status, nil, []byte(tc.body))
		require.NoError(t, err)
		require.Nil(t, out.Next)
		if tc.passed {
			require.Nil(t, failure)
			require.JSONEq(t, `{"status":"completed","safe_to_retry":false,`+ok[1:], string(out.Body))
		} else {
			require.NotNil(t, failure)
			require.Equal(t, "mj_unconfirmed", failure.Code)
			require.Equal(t, max(http.StatusBadGateway, tc.status), failure.Status)
			require.Contains(t, failure.Message, "do not resubmit")
		}
	}
}

func TestOrbisNiji(t *testing.T) {
	p := loadBuiltinPluginForStageTest(t, "orbis-mj-single")
	ctx := t.Context()
	refs := make([]any, 15)
	for i := range refs {
		refs[i] = "https://cdn.test/ref"
	}
	payload := map[string]any{"prompt": "boat", "input_images": refs[:14], "sref": refs[:14], "style": "raw"}
	decode := func(model string) (any, error) {
		return p.Engine.CallPath(ctx, "protocols", []string{"openai_image", "decodeRequest"}, map[string]any{
			"model": model, "operation": "generate", "body": map[string]any{"kind": "json", "value": payload},
		})
	}
	const model = "midjourney-niji-8"
	intent, err := decode(model)
	require.NoError(t, err)
	body := intent.(map[string]any)["requestBody"].(map[string]any)
	require.Equal(t, model, body["model"])
	require.Len(t, body["input_images"], 14)
	payload["input_images"] = refs
	_, err = decode(model)
	require.Error(t, err)
	_, err = decode("midjourney-v9-单张")
	require.NoError(t, err)
	payload = map[string]any{"prompt": "boat --oref https://cdn.test/ref"}
	_, err = decode(model)
	require.Error(t, err)
	driver := map[string]any{"model": model, "taskId": "ref_1"}
	data := map[string]any{"id": "ref_1", "model": model, "status": "completed", "metadata": map[string]any{"url": "https://cdn.test/out.jpg"}}
	result, err := p.CallParseTaskResult(ctx, driver, data, map[string]any{"status": 200})
	require.NoError(t, err)
	require.Equal(t, "SUCCESS", result.Status)
	data["model"] = "midjourney-v9"
	result, err = p.CallParseTaskResult(ctx, driver, data, map[string]any{"status": 200})
	require.NoError(t, err)
	require.Equal(t, "UNKNOWN", result.Status)
}

func TestOrbisSingle(t *testing.T) {
	p := loadBuiltinPluginForStageTest(t, "orbis-mj-single")
	require.Equal(t, []string{"midjourney-v9-单张", "midjourney-niji-8"}, p.Meta.Models)
	require.Len(t, p.Meta.Protocols, 1)
	require.Equal(t, p.Meta.Models, p.Meta.Protocols[0].Models)
	ctx := t.Context()
	decode := func(payload map[string]any) (any, error) {
		return p.Engine.CallPath(ctx, "protocols", []string{"openai_image", "decodeRequest"}, map[string]any{
			"operation": "generate", "model": "midjourney-v9-单张", "body": map[string]any{"kind": "json", "value": payload},
		})
	}
	for _, bad := range []map[string]any{{"n": 2}, {"resolution": "4k"}, {"task_id": "old"}, {"spec": "hd"}} {
		bad["prompt"] = "boat"
		_, err := decode(bad)
		require.Error(t, err)
	}
	intent, err := decode(map[string]any{"prompt": "boat", "n": 1, "images": []any{"https://cdn.test/ref"}})
	require.NoError(t, err)
	require.Equal(t, "midjourney-v9-单张", intent.(map[string]any)["model"])
	driver := map[string]any{"model": "midjourney-v9-单张", "requestBody": intent.(map[string]any)["requestBody"], "baseUrl": "https://orbis.test", "taskId": "task_1"}
	request, err := p.Engine.Call(ctx, "buildSubmitRequest", driver)
	require.NoError(t, err)
	body := request.(map[string]any)["body"].(map[string]any)
	require.Equal(t, "midjourney-v9", body["model"])
	require.Equal(t, "standard", body["spec"])
	require.Contains(t, body, "input_images")
	require.NotContains(t, body, "n")
	query, err := p.Engine.Call(ctx, "buildQueryRequest", driver)
	require.NoError(t, err)
	require.Equal(t, "https://orbis.test/v1/tasks/task_1", query.(map[string]any)["url"])
	data := map[string]any{"id": "task_1", "status": "completed", "metadata": map[string]any{"url": "https://cdn.test/out.jpg"}}
	result, err := p.CallParseTaskResult(ctx, driver, data, map[string]any{"status": 200})
	require.NoError(t, err)
	require.Equal(t, "SUCCESS", result.Status)
	reply, err := p.Engine.CallPath(ctx, "protocols", []string{"openai_image", "render"}, nil, map[string]any{"data": data})
	require.NoError(t, err)
	require.Equal(t, []any{map[string]any{"url": "https://cdn.test/out.jpg"}}, reply.(map[string]any)["data"])
	for _, tc := range []struct{ id, status, want string }{{"other", "completed", "UNKNOWN"}, {"task_1", "completed", "FAILURE"}, {"task_1", "queued", "QUEUED"}, {"task_1", "in_progress", "IN_PROGRESS"}, {"task_1", "failed", "FAILURE"}} {
		result, err := p.CallParseTaskResult(ctx, driver, map[string]any{"id": tc.id, "status": tc.status}, map[string]any{"status": 200})
		require.NoError(t, err)
		require.Equal(t, tc.want, result.Status)
	}
}
