// Command muse-acceptance runs isolated video checks outside the HTTP server.
// Only the original single DirectAPI mode supports provisioning. Comparison
// children receive one scoped key each and never open a production DSN.
package main

import (
	"bytes"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	_ "github.com/QuantumNous/new-api/plugins"
	"github.com/QuantumNous/new-api/relay/channel"
	adapter "github.com/QuantumNous/new-api/relay/channel/task/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

const (
	modelName = service.DirectAPIMuseFast
	// Native console units: 500,000 per CNY. A 4-second job costs CNY 0.20
	// on the authenticated quote. Even the public quote fits CNY 0.40.
	quota    = 200000
	maxVideo = 64 << 20
)

var (
	validName = regexp.MustCompile(`^MagiRouter-Muse-[a-zA-Z0-9-]{1,24}$`)
	validID   = regexp.MustCompile(`^task_[a-zA-Z0-9_-]{1,123}$`)
)

type managementTransport struct {
	base http.RoundTripper
	uid  int
	auth string
}

func (t managementTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.URL.Scheme+"://"+r.URL.Host != service.DirectAPIConsole || !strings.HasPrefix(r.URL.Path, "/api/token/") {
		return nil, errors.New("unexpected management request")
	}
	req := r.Clone(r.Context())
	req.Header.Set("New-Api-User", strconv.Itoa(t.uid))
	req.Header.Set("Authorization", "Bearer "+t.auth)
	return t.base.RoundTrip(req)
}

// The claim precedes issuance and submission. An absent or partial receipt
// after a claim is never authority for another POST. Keep IDs private and do
// not serialize the channel, provider reply, request body, or credentials.
type receipt struct {
	Name, Public, Remote string
	State                common.RawMessage
	Started              int64
	CredentialRef        string
}

func reserve(path string, data []byte) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return errors.New("state already exists or is inaccessible")
	}
	defer f.Close()
	if _, err = f.Write(data); err != nil || f.Sync() != nil {
		return errors.New("cannot persist acceptance state")
	}
	return nil
}

func isolatedDraft(name string) (model.Channel, error) {
	return openDraft(name, service.DirectAPIMuseDraft(name))
}

func openDraft(name string, draft model.Channel) (model.Channel, error) {
	if !validName.MatchString(name) {
		return draft, errors.New("invalid reserved name")
	}
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Discard})
	if err != nil {
		return draft, errors.New("isolated database unavailable")
	}
	sqlDB, err := db.DB()
	if err != nil {
		return draft, errors.New("isolated database unavailable")
	}
	sqlDB.SetMaxOpenConns(1)
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	model.DB = db
	if db.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.SystemTask{}) != nil || draft.Insert() != nil {
		return draft, errors.New("cannot create isolated disabled draft")
	}
	return draft, nil
}

func verifyScope(ctx context.Context, client *http.Client, key string, route videoRoute) bool {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, route.origin+"/v1/models", nil)
	if err != nil {
		return false
	}
	req.Header.Set("Authorization", "Bearer "+key)
	res, err := client.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	var result struct {
		Success *bool `json:"success"`
		Error   any   `json:"error"`
		Data    []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	limited := &io.LimitedReader{R: res.Body, N: (1 << 20) + 1}
	if res.StatusCode != http.StatusOK || common.DecodeJsonBody(limited, &result) != nil || limited.N == 0 ||
		(result.Success != nil && !*result.Success) || result.Error != nil || len(result.Data) == 0 {
		return false
	}
	// DirectAPI supports a single-model allowlist. Manxiaobai authorizes a
	// dedicated Muse group, not one resolution. Never infer the submitted
	// model from its catalogue: matchesWire pins the 720p ID independently.
	found := false
	for _, item := range result.Data {
		if item.ID == route.upstream && !found {
			found = true
		} else if route != mxbRoute || item.ID != "muse-video-2.0-hd-v" || len(result.Data) != 2 {
			return false
		}
	}
	return found
}

func prepare(ctx context.Context, draft model.Channel, management *http.Client, supplied string, resume bool) (*model.Channel, error) {
	direct := *service.GetHttpClient()
	direct.Timeout = 30 * time.Second
	direct.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	if supplied == "" {
		if resume || management == nil {
			return nil, errors.New("original scoped key required; no issuance on resume")
		}
		if err := service.ProvisionDirectAPIMuse(ctx, management, draft, quota, time.Now().Add(24*time.Hour)); err != nil {
			return nil, err
		}
	} else {
		// A separately issued console key is checked before it reaches the
		// locked draft. It cannot be used as account management authorization.
		if !strings.HasPrefix(supplied, "sk-") || strings.ContainsAny(supplied, " \r\n\t*…") || !verifyScope(ctx, &direct, supplied, directRoute) {
			return nil, errors.New("console key scope not confirmed")
		}
		if model.BindUpstreamToken(draft.Id, draft, "HOLO", supplied) != nil {
			return nil, errors.New("console key binding failed")
		}
	}
	bound, err := model.GetChannelById(draft.Id, true)
	if err != nil || bound.Status != common.ChannelStatusManuallyDisabled || bound.Key == "" || bound.GetBaseURL() != service.DirectAPIGateway ||
		bound.Models != modelName || (supplied == "" && !verifyScope(ctx, &direct, bound.Key, directRoute)) {
		return nil, errors.New("scoped draft not verified; check issued token before continuing")
	}
	return bound, nil
}

// A nil order stops after the same adapter and wire checks used for dispatch.
func prepareOrSubmit(ctx context.Context, route videoRoute, a *adapter.TaskAdaptor, info *relaycommon.RelayInfo, body map[string]any, order *receipt) error {
	g := jsplugin.DefaultRegistry.Generation()
	plugin, ok := g.Get(route.plugin)
	if !ok || plugin.Meta.BaseURL != route.origin || info.ChannelBaseUrl != route.origin ||
		info.OriginModelName != route.public || info.UpstreamModelName != route.upstream {
		return errors.New("unexpected driver")
	}
	// The relay owns and closes the incoming body even when the decoded
	// protocol request is pinned separately, as it is for this local check.
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "/v1/videos", http.NoBody)
	if err != nil {
		return errors.New("cannot initialize video request")
	}
	c := &gin.Context{Request: req}
	c.Request.Header.Set("Content-Type", "application/json")
	defer common.CleanupBodyStorage(c)
	request := jsplugin.ProtocolRequestContext{Protocol: "openai_video", Operation: "create", Model: route.public,
		RouteRequestContext: jsplugin.RouteRequestContext{Body: map[string]any{"kind": "json", "value": body}}}
	request.UpstreamModel = route.upstream
	c.Set(jsplugin.ContextKeyProtocolRequest, request)
	c.Set(jsplugin.ContextKeyPinnedEndpoint, jsplugin.PinnedEndpoint{Generation: g, Plugin: plugin, Protocol: request.Protocol, Model: route.public})
	a.Init(info)
	if a.ValidateRequestAndSetAction(c, info) != nil {
		return errors.New("video request rejected locally")
	}
	facts, err := a.ExtractUsageFactsValidated(c, info)
	if err != nil || facts["seconds"] != float64(4) || facts["resolution"] != "720p" {
		return errors.New("unexpected procurement units")
	}
	wire, err := a.BuildRequestBody(c, info)
	if err != nil || wire == nil {
		return errors.New("video encoding failed")
	}
	payload, err := io.ReadAll(io.LimitReader(wire, 16385))
	destination, urlErr := a.BuildRequestURL(info)
	if err != nil || urlErr != nil || len(payload) > 16384 || !route.matchesWire(info.PublicTaskID, destination, body, payload) {
		return errors.New("unexpected adapter destination or video parameters")
	}
	if order == nil {
		return nil
	}
	// A single-use reader prevents transport replay even with an idempotency header.
	res, err := a.DoRequest(c, info, struct{ io.Reader }{bytes.NewReader(payload)})
	if err != nil || res == nil {
		return errors.New("submission uncertain; check original order")
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		return fmt.Errorf("submission HTTP %d; do not resubmit", res.StatusCode)
	}
	result, issue := a.ParseResponse(c, res, info)
	if issue != nil || result == nil || result.Immediate != nil || !route.validRemote(result.UpstreamTaskID) || len(result.PluginState) == 0 {
		return errors.New("missing receipt; check original order")
	}
	order.Remote = result.UpstreamTaskID
	order.State = result.PluginState
	return nil
}

func download(ctx context.Context, route videoRoute, a *adapter.TaskAdaptor, task *model.Task, artifact, remote string) ([]byte, error) {
	d, err := a.BuildContentRequest(ctx, task, artifact, channel.TaskArtifactClientRequest{Method: http.MethodGet})
	failed := errors.New("original video download failed")
	if err != nil || d == nil || d.Method != http.MethodGet || d.Body != nil ||
		(d.Credentialless && route != directRoute) || (!d.Credentialless && d.URL != route.origin+"/v1/videos/"+remote+"/content") {
		return nil, failed
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, d.URL, nil)
	if err != nil {
		return nil, failed
	}
	client := *service.GetHttpClient()
	if d.Credentialless {
		if len(d.Headers) != 0 || req.URL.Scheme != "https" || req.URL.User != nil || service.ValidateSSRFProtectedFetchURL(d.URL) != nil {
			return nil, failed
		}
		client = *service.GetSSRFProtectedHTTPClient()
	} else {
		for k, v := range d.Headers {
			req.Header.Set(k, v)
		}
	}
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	res, err := client.Do(req)
	if err != nil {
		return nil, failed
	}
	defer res.Body.Close()
	mime := strings.ToLower(strings.TrimSpace(strings.SplitN(res.Header.Get("Content-Type"), ";", 2)[0]))
	if res.StatusCode != 200 || res.ContentLength > maxVideo || res.Header.Get("Content-Range") != "" ||
		(mime != "video/mp4" && mime != "application/octet-stream") {
		return nil, failed
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, maxVideo+1))
	if err != nil || len(data) > maxVideo || len(data) < 24 || !bytes.Equal(data[4:8], []byte("ftyp")) ||
		(res.ContentLength > 0 && int64(len(data)) != res.ContentLength) {
		return nil, failed
	}
	return data, nil
}

func run(ctx context.Context, name, dir string, resume bool, input io.Reader, management *http.Client, supplied string) error {
	draft, err := isolatedDraft(name)
	if err != nil {
		return err
	}
	db, _ := model.DB.DB()
	defer db.Close()
	view, err := model.PreviewDisabledVideoContract(draft, jsplugin.DefaultRegistry.Generation())
	if err != nil {
		return errors.New("driver contract unavailable")
	}
	if !view.MatchingChannels(model.ContractIntent{Protocol: "video-api", Mode: "text", Resolution: "720p", Ratio: "16:9", Seconds: 4, StandardVideo: true, AudioSet: true, Audio: true})[draft.Group][draft.Id] {
		return errors.New("draft does not support this request")
	}
	contract, err := common.Marshal(view)
	if err != nil {
		return errors.New("invalid draft contract")
	}
	if dir == "" && input == nil && !resume {
		fmt.Println(string(contract))
		return nil
	}
	var body map[string]any
	if !resume {
		if input == nil {
			return errors.New("video request required")
		}
		limited := &io.LimitedReader{R: input, N: 8193}
		if common.DecodeJsonBody(limited, &body) != nil || limited.N == 0 ||
			body["model"] != modelName || body["seconds"] != float64(4) || body["magi_contract_version"] != view.Version ||
			body["magi_video_mode"] != "text" || body["generate_audio"] != true || body["resolution"] != "720p" ||
			body["aspect_ratio"] != "16:9" || len(body) != 8 {
			return errors.New("invalid four-second video request")
		}
		if prompt, ok := body["prompt"].(string); !ok || strings.TrimSpace(prompt) == "" {
			return errors.New("test prompt required")
		}
		if dir == "" {
			return nil
		}
	}
	if !filepath.IsAbs(dir) {
		return errors.New("invalid state directory")
	}
	if !resume && (management == nil) == (supplied == "") {
		return errors.New("select exactly one secure authorization method")
	}
	if !resume && os.Mkdir(dir, 0700) != nil {
		return errors.New("state already exists; check the original receipt")
	}
	stateDir, err := os.Lstat(dir)
	if err != nil || !stateDir.IsDir() || stateDir.Mode()&os.ModeSymlink != 0 {
		return errors.New("invalid private state directory")
	}
	claim, saved := filepath.Join(dir, "claim"), filepath.Join(dir, "receipt.json")
	var order receipt
	if resume {
		raw, err := os.ReadFile(saved)
		if err != nil || common.Unmarshal(raw, &order) != nil || order.Name != name || order.Started <= 0 ||
			!validID.MatchString(order.Public) || !validID.MatchString(order.Remote) || len(order.State) == 0 {
			return errors.New("original receipt required")
		}
		// Model access alone cannot establish ownership of the original task.
		if supplied == "" || order.CredentialRef != model.AccessTokenFingerprint(supplied) {
			return errors.New("original scoped credential required")
		}
	} else {
		order = receipt{Name: name, Public: model.GenerateTaskID(), Started: time.Now().UnixMilli()}
		if reserve(claim, []byte(name)) != nil {
			return errors.New("existing claim; use the original receipt only")
		}
	}
	bound, err := prepare(ctx, draft, management, supplied, resume)
	if err != nil {
		return err
	}
	return deliver(ctx, directRoute, bound, dir, body, order, resume, false)
}

func (route videoRoute) relay(bound *model.Channel, public string) (*adapter.TaskAdaptor, *relaycommon.RelayInfo, error) {
	plugin, ok := jsplugin.DefaultRegistry.Get(route.plugin)
	expected := route.draft(bound.Name)
	if !ok || plugin.Meta.BaseURL != route.origin || bound.GetBaseURL() != route.origin || bound.Models != route.public ||
		bound.GetModelMapping() != expected.GetModelMapping() || bound.Status != common.ChannelStatusManuallyDisabled || bound.Key == "" {
		return nil, nil, errors.New("unexpected disabled draft")
	}
	info := &relaycommon.RelayInfo{OriginModelName: route.public, IsChannelTest: true,
		TaskRelayInfo: &relaycommon.TaskRelayInfo{PublicTaskID: public},
		ChannelMeta: &relaycommon.ChannelMeta{ChannelId: bound.Id, ChannelType: bound.Type,
			ChannelBaseUrl: route.origin, UpstreamModelName: route.upstream, ApiKey: bound.Key}}
	return adapter.New(plugin), info, nil
}

func deliver(ctx context.Context, route videoRoute, bound *model.Channel, dir string, body map[string]any, order receipt, resume, comparison bool) error {
	a, info, err := route.relay(bound, order.Public)
	if err != nil {
		return err
	}
	if !resume {
		saved, public := filepath.Join(dir, "receipt.json"), filepath.Join(dir, "public.json")
		order.CredentialRef = model.AccessTokenFingerprint(bound.Key)
		if err = prepareOrSubmit(ctx, route, a, info, body, &order); err != nil {
			return err
		}
		data, err := common.Marshal(order)
		if err != nil || reserve(saved, data) != nil {
			return errors.New("receipt not stored; check original order")
		}
		// The studio verifier gets only the locally generated reference and
		// original start time. The upstream ID and plugin state stay private.
		safe, err := common.Marshal(map[string]any{"publicId": order.Public, "submittedAt": order.Started})
		if err != nil || reserve(public, safe) != nil {
			return errors.New("cannot expose local receipt; check original order")
		}
	}
	if resume && route == directRoute {
		// A pre-rename receipt still owns its original public model. Never
		// rewrite the saved identity or expose that name for new orders.
		var state struct {
			Model string `json:"model"`
		}
		if common.Unmarshal(order.State, &state) != nil || (state.Model != route.public && state.Model != route.upstream) {
			return errors.New("unexpected original Muse model")
		}
		info.OriginModelName = state.Model
	}
	task := &model.Task{TaskID: order.Public, ChannelId: bound.Id, Action: "text_to_video", Status: model.TaskStatusSubmitted,
		Properties:  model.Properties{OriginModelName: info.OriginModelName, UpstreamModelName: route.upstream},
		PrivateData: model.TaskPrivateData{UpstreamTaskID: order.Remote, PluginState: order.State}}
	probe := &service.UpstreamTaskProbe{VideoTask: task, VideoAdaptor: a}
	// A vendor may spend longer in its queue than one ten-minute probe window.
	// Continue only a timed-out poll, with the same task, state and total deadline.
	for {
		issue := service.FollowUpstreamGeneration(ctx, info, nil, probe)
		if issue == nil {
			break
		}
		if !comparison || ctx.Err() != nil || issue.StatusCode != http.StatusGatewayTimeout {
			return errors.New("original order not delivered; do not resubmit")
		}
	}
	remote, err := route.deliveredID(task)
	if err != nil {
		return err
	}
	// A fresh local task ID must not disguise the same upstream job twice.
	if comparison && reserve(filepath.Join(filepath.Dir(dir), "seen-"+digest(remote)), []byte("seen")) != nil {
		return errors.New("repeated or unrecordable comparison task")
	}
	video, err := download(ctx, route, a, task, probe.VideoArtifactKey, remote)
	if err != nil {
		return err
	}
	if reserve(filepath.Join(dir, "delivery.mp4"), video) != nil {
		return errors.New("cannot store verified response")
	}
	fmt.Printf("downloaded %d bytes; decoding required\n", len(video))
	return nil
}

func main() {
	name := flag.String("name", "", "unique MagiRouter-Muse- reservation name")
	state := flag.String("state", "", "absolute private acceptance directory")
	check := flag.Bool("check-request", false, "validate a studio request from stdin without issuing or submitting")
	paid := flag.Bool("submit-once", false, "authorize one four-second paid submission")
	resume := flag.Bool("resume", false, "only query a previously accepted order")
	comparison := comparisonFlags()
	flag.Parse()
	if flag.NArg() != 0 || (*paid && *resume) || (*check && (*paid || *resume)) ||
		(comparison.enabled() && (*paid || *resume)) || (!comparison.enabled() && (*paid || *resume) != (*state != "")) {
		fmt.Fprintln(os.Stderr, "choose a preview, a single submission, or a receipt lookup")
		os.Exit(2)
	}
	gin.SetMode(gin.ReleaseMode)
	service.InitHttpClient()
	service.GetHttpClient().Timeout = 45 * time.Second
	service.GetHttpClient().CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	deadline := 12 * time.Minute
	if comparison.enabled() {
		deadline = 30 * time.Minute
	}
	ctx, cancel := context.WithTimeout(context.Background(), deadline)
	defer cancel()
	if comparison.enabled() {
		if err := comparison.run(ctx, *name, *state, *check, os.Stdin); err != nil {
			// Only fixed preflight stages may reach an operator. Vendor errors and IDs stay private.
			summary := "comparison stopped; inspect the original reservation, never resubmit"
			if comparison.preflight {
				switch {
				case errors.Is(err, errRound):
					summary = "invalid reservation"
				case errors.Is(err, errComparisonScope):
					summary = "catalogue check failed"
				default:
					summary = "adapter check failed"
				}
			}
			fmt.Fprintln(os.Stderr, summary)
			os.Exit(1)
		}
		return
	}
	var management *http.Client
	if auth := os.Getenv("DIRECTAPI_MANAGEMENT_TOKEN"); auth != "" && *paid {
		uid, err := strconv.Atoi(os.Getenv("DIRECTAPI_USER_ID"))
		if err != nil || uid < 1 || strings.ContainsAny(auth, " \r\n\t") {
			fmt.Fprintln(os.Stderr, "invalid management configuration")
			os.Exit(2)
		}
		management = &http.Client{Transport: managementTransport{base: http.DefaultTransport, uid: uid, auth: auth}}
	}
	var input io.Reader
	if *paid || *check {
		input = os.Stdin
	}
	if err := run(ctx, *name, *state, *resume, input, management, os.Getenv("DIRECTAPI_MUSE_KEY")); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
