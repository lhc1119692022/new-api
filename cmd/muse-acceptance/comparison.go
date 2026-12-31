package main

import (
	"context"
	"crypto/sha256"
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
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/service"
)

type videoRoute struct {
	role, public, upstream, plugin, origin, group string
}

// The vendor origins, group and single-model mapping are pinned to the reviewed
// drafts (deploy/manxiaobai_rollout.py and service.DirectAPIMuseDraft).
var (
	directRoute = videoRoute{"candidate", modelName, service.DirectAPIMuse, "holo-omni", service.DirectAPIGateway, "HOLO"}
	mxbRoute    = videoRoute{"control", "muse-video-2-720p", "muse-video-2.0-v", "manxiaobai-video", "https://manxiaobai.top", "muse图片视频专属分组"}
	slotRoutes  = [...]videoRoute{directRoute, mxbRoute, mxbRoute, directRoute}
	mxbID       = regexp.MustCompile(`^task_[a-zA-Z0-9_-]{5,160}$`)
	compareKey  = regexp.MustCompile(`^sk-[a-zA-Z0-9_-]{8,512}$`)
	errRound    = errors.New("invalid or occupied comparison round")
)

func (route videoRoute) draft(name string) model.Channel {
	if route == directRoute {
		return service.DirectAPIMuseDraft(name)
	}
	return model.Channel{Type: constant.ChannelTypeTaskPlugin, Name: name, Models: route.public,
		Group: "「视频」特惠", BaseURL: common.GetPointer(route.origin), TestModel: common.GetPointer(route.public),
		Priority: common.GetPointer(int64(10)), Status: common.ChannelStatusManuallyDisabled,
		ModelMapping: common.GetPointer(`{"muse-video-2-720p":"muse-video-2.0-v"}`),
		Setting:      common.GetPointer(`{"upstream_group_name":"muse图片视频专属分组","upstream_group_ratio":1,"task_plugin_key":"manxiaobai-video"}`)}
}

func (route videoRoute) validRemote(id string) bool {
	if route == mxbRoute {
		return mxbID.MatchString(id)
	}
	return validID.MatchString(id)
}

// A numbered Manxiaobai submission can initially have only a request ID. The
// adapter, not the caller, resolves it to the verified content task in state.
func (route videoRoute) deliveredID(task *model.Task) (string, error) {
	remote := task.GetUpstreamTaskID()
	if route == mxbRoute {
		var state struct {
			RequestID string `json:"requestId"`
			RemoteID  string `json:"remoteId"`
			Verified  bool   `json:"verified"`
		}
		if common.Unmarshal(task.PrivateData.PluginState, &state) != nil || !state.Verified || state.RequestID != task.TaskID ||
			state.RemoteID == task.TaskID || (remote != state.RemoteID && remote != state.RequestID) {
			return "", errors.New("unverified original content task")
		}
		remote = state.RemoteID
	}
	if !route.validRemote(remote) {
		return "", errors.New("invalid content identity")
	}
	return remote, nil
}

// Check the bytes produced by the adapter without rewriting them. Even a
// defaulted audio switch on only one side invalidates the paired experiment.
func (route videoRoute) matchesWire(publicID, destination string, body map[string]any, raw []byte) bool {
	var wire map[string]any
	path, duration := "/v1/videos", "seconds"
	if route == mxbRoute {
		path, duration = path+"/requests/"+publicID, "duration"
	}
	prompt, ok := body["prompt"].(string)
	if !ok || destination != route.origin+path || common.Unmarshal(raw, &wire) != nil || wire["model"] != route.upstream ||
		wire[duration] != float64(4) || wire["aspect_ratio"] != "16:9" || wire["resolution"] != "720p" ||
		wire["prompt"] != strings.TrimSpace(prompt) {
		return false
	}
	if audio, explicit := body["generate_audio"]; explicit {
		return route == directRoute && len(wire) == 6 && audio == true && wire["generate_audio"] == true
	}
	return len(wire) == 5
}

var errComparisonScope = errors.New("dedicated model scope not confirmed")

type comparisonMode struct {
	role      string
	preflight bool
	remaining bool
	finalOnly bool
	slot      int
}

func comparisonFlags() *comparisonMode {
	var mode comparisonMode
	flag.StringVar(&mode.role, "comparison", "", "isolated comparison role: candidate or control")
	flag.BoolVar(&mode.preflight, "preflight", false, "verify the dedicated key and reserve its role; no submission")
	flag.BoolVar(&mode.remaining, "continue-pair", false, "query the accepted first control; allow only the two unclaimed final slots")
	flag.BoolVar(&mode.finalOnly, "final-only", false, "only the final candidate after a separately checked vendor delivery")
	flag.IntVar(&mode.slot, "dispatch-slot", 0, "one previously authorized comparison slot, 1 through 4")
	return &mode
}

func (m comparisonMode) enabled() bool {
	return m.role != "" || m.preflight || m.remaining || m.finalOnly || m.slot != 0
}

type roundClaim struct {
	Name               string  `json:"name"`
	MinimumGainPercent float64 `json:"minimumGainPercent"`
	ExpectedFen        int     `json:"expectedFen"`
	StartedAt          int64   `json:"startedAt"`
}

type approval struct {
	Role, CredentialRef, Conditions, Version string
}

func digest(value string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(value))) }

func readState(path string, value any) bool {
	stat, err := os.Lstat(path)
	if err != nil || !stat.Mode().IsRegular() || stat.Size() < 1 || stat.Size() > 2048 {
		return false
	}
	raw, err := os.ReadFile(path)
	return err == nil && common.Unmarshal(raw, value) == nil
}

func slotDir(dir string, slot int) string { return filepath.Join(dir, "slot-"+strconv.Itoa(slot)) }

func (m comparisonMode) checkRound(dir, name string) error {
	var claim roundClaim
	real, err := filepath.EvalSymlinks(dir)
	if err != nil || !filepath.IsAbs(dir) || filepath.Clean(dir) != dir || real != dir || filepath.Base(dir) != name ||
		filepath.Base(filepath.Dir(dir)) != "muse-comparison" || !readState(filepath.Join(dir, "claim.json"), &claim) ||
		claim.Name != name || claim.ExpectedFen != 48 || !(claim.MinimumGainPercent > 0 && claim.MinimumGainPercent < 100) {
		return errRound
	}
	start := claim.StartedAt
	if m.remaining {
		var continuation roundClaim
		if !readState(filepath.Join(dir, "continuation.json"), &continuation) || continuation.Name != claim.Name ||
			continuation.MinimumGainPercent != claim.MinimumGainPercent || continuation.ExpectedFen != claim.ExpectedFen ||
			continuation.StartedAt < start || continuation.StartedAt-start > int64(24*time.Hour/time.Millisecond) {
			return errRound
		}
		start = continuation.StartedAt
	}
	if age := time.Since(time.UnixMilli(start)); age < 0 || age > time.Hour {
		return errRound
	}
	for i := range slotRoutes {
		path := slotDir(dir, i+1)
		stat, err := os.Lstat(path)
		if m.finalOnly && i == 2 {
			// Provider playback is proof of delivery, never an uninterrupted speed sample.
			var observed struct {
				Source, Status                     string
				SubmittedAt                        int64
				ChargedFen, Seconds, Width, Height int
				Frames                             int
				AudioDecoded, Ended, Interrupted   bool
			}
			var order receipt
			var control approval
			id, claimErr := os.ReadFile(filepath.Join(path, "claim"))
			if err != nil || !stat.IsDir() || stat.Mode()&os.ModeSymlink != 0 || claimErr != nil ||
				!readState(filepath.Join(path, "browser-check.json"), &observed) || !readState(filepath.Join(path, "receipt.json"), &order) ||
				!readState(filepath.Join(dir, "control.json"), &control) || order.Name != name || order.Started != observed.SubmittedAt ||
				order.Started < start || order.CredentialRef == "" || order.CredentialRef != control.CredentialRef || string(id) != order.Public ||
				!validID.MatchString(order.Public) || !mxbRoute.validRemote(order.Remote) || len(order.State) == 0 ||
				observed.Source != "provider-console-playback" || observed.Status != "success" || observed.ChargedFen != 4 ||
				observed.Seconds != 4 || observed.Width != 1280 || observed.Height != 720 || observed.Frames < 4 ||
				!observed.AudioDecoded || !observed.Ended || !observed.Interrupted {
				return errRound
			}
			continue
		}
		if m.remaining && !m.finalOnly && i == 1 && m.slot <= 2 {
			if err != nil || !stat.IsDir() || stat.Mode()&os.ModeSymlink != 0 {
				return errRound
			}
			continue
		}
		if i+1 < m.slot || (m.remaining && i == 0) || (m.finalOnly && i == 1) {
			if err != nil || !stat.IsDir() || stat.Mode()&os.ModeSymlink != 0 {
				return errRound
			}
			var sample struct {
				Outcome     string `json:"outcome"`
				Elapsed     int64  `json:"elapsedMs"`
				Interrupted *bool  `json:"interrupted"`
			}
			// A recovered first control unlocks only the unused pair, never a speed verdict.
			if !readState(filepath.Join(path, "verified.json"), &sample) || sample.Outcome != "verified" ||
				sample.Elapsed <= 0 || sample.Interrupted == nil || *sample.Interrupted != (m.remaining && i == 1) {
				return errRound
			}
		} else if !os.IsNotExist(err) {
			return errRound
		}
	}
	return nil
}

func (m comparisonMode) run(ctx context.Context, name, dir string, check bool, input io.Reader) error {
	// The paired entry point cannot issue tokens or fall back to ambient keys.
	for _, key := range []string{"DIRECTAPI_MANAGEMENT_TOKEN", "DIRECTAPI_USER_ID", "DIRECTAPI_MUSE_KEY", "MANXIAOBAI_MUSE_KEY"} {
		if os.Getenv(key) != "" {
			return errRound
		}
	}
	return m.execute(ctx, name, dir, check, input, os.Getenv("MUSE_COMPARISON_KEY"))
}

func (m comparisonMode) execute(ctx context.Context, name, dir string, check bool, input io.Reader, key string) error {
	route := directRoute
	if m.role == mxbRoute.role {
		route = mxbRoute
	}
	online := m.preflight || m.slot != 0
	if m.finalOnly && (!m.remaining || route != directRoute || (!m.preflight && m.slot != 4)) {
		return errRound
	}
	if (m.remaining && (!online || m.slot == 1)) || m.role != route.role || m.slot < 0 || m.slot > len(slotRoutes) || (m.slot > 0 && (m.preflight || slotRoutes[m.slot-1] != route)) ||
		online != (dir != "") || (online && (check || name == "MagiRouter-Muse-preview" || !compareKey.MatchString(key))) || (!online && key != "") {
		return errRound
	}
	draft, err := openDraft(name, route.draft(name))
	if err != nil {
		return err
	}
	db, _ := model.DB.DB()
	defer db.Close()
	view, err := model.PreviewDisabledVideoContract(draft, jsplugin.DefaultRegistry.Generation())
	intent := model.ContractIntent{Protocol: "video-api", Mode: "text", Resolution: "720p", Ratio: "16:9", Seconds: 4, StandardVideo: true}
	if err != nil || !view.MatchingChannels(intent)[draft.Group][draft.Id] {
		return errors.New("no matching comparison contract")
	}
	// Restrict only this isolated preview to the controls common to both real
	// providers. Neither adapter needs an explicit audio switch. Never weaken a
	// required setting or use this view for the original single-job command.
	caps := &view.Variants[0].Capabilities
	if caps.AudioRequired != nil && *caps.AudioRequired {
		return errors.New("comparison cannot omit required audio control")
	}
	caps.NativeAudio, caps.DefaultAudio = common.GetPointer(false), nil
	if !online && !check {
		contract, err := common.Marshal(view)
		if err != nil {
			return errors.New("invalid comparison contract")
		}
		fmt.Println(string(contract))
		return nil
	}
	var body map[string]any
	limited := &io.LimitedReader{R: input, N: 8193}
	if input == nil || common.DecodeJsonBody(limited, &body) != nil || limited.N == 0 || len(body) != 7 ||
		body["model"] != route.public || body["magi_contract_version"] != view.Version || body["magi_video_mode"] != "text" ||
		body["seconds"] != float64(4) || body["resolution"] != "720p" || body["aspect_ratio"] != "16:9" {
		return errors.New("invalid comparison request")
	}
	prompt, ok := body["prompt"].(string)
	if !ok || prompt == "" || strings.TrimSpace(prompt) != prompt {
		return errors.New("invalid comparison prompt")
	}
	if online && m.checkRound(dir, name) != nil {
		return errRound
	}
	order := receipt{Name: name, Public: model.GenerateTaskID(), Started: time.Now().UnixMilli()}
	if !online {
		// The driver requires a non-empty API key even when only encoding. No
		// request leaves this branch; there is no credential or order on disk.
		draft.Key = "offline-only"
	} else {
		if model.BindUpstreamToken(draft.Id, draft, route.group, key) != nil {
			return errors.New("comparison draft binding failed")
		}
		bound, err := model.GetChannelById(draft.Id, true)
		if err != nil || bound.Key != key {
			return errors.New("comparison key not bound")
		}
		draft = *bound
	}
	proof := approval{route.role, model.AccessTokenFingerprint(key), digest(prompt), view.Version}
	if m.slot == 0 {
		a, info, err := route.relay(&draft, order.Public)
		if err != nil || prepareOrSubmit(ctx, route, a, info, body, nil) != nil {
			return errors.New("adapter preflight failed")
		}
		if !online {
			return nil
		}
		if m.remaining {
			var original approval
			if !readState(filepath.Join(dir, route.role+".json"), &original) || proof != original {
				return errRound
			}
		}
		client := *service.GetHttpClient()
		client.Timeout = 30 * time.Second
		client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
		if !verifyScope(ctx, &client, key, route) {
			return errComparisonScope
		}
		if m.remaining {
			return nil
		}
		data, err := common.Marshal(proof)
		if err != nil || reserve(filepath.Join(dir, route.role+".json"), data) != nil {
			return errRound
		}
		return nil
	}
	var candidate, control approval
	if !readState(filepath.Join(dir, "candidate.json"), &candidate) || !readState(filepath.Join(dir, "control.json"), &control) ||
		candidate.Role != directRoute.role || control.Role != mxbRoute.role || candidate.Conditions != control.Conditions ||
		candidate.Version == "" || control.Version == "" ||
		candidate.CredentialRef == "" || control.CredentialRef == "" || candidate.CredentialRef == control.CredentialRef ||
		(route == directRoute && proof != candidate) || (route == mxbRoute && proof != control) {
		return errRound
	}
	path := slotDir(dir, m.slot)
	if m.remaining && m.slot == 2 {
		// This branch must never reach the claim-and-submit path, even with a missing receipt.
		var original receipt
		var public struct {
			PublicID    string `json:"publicId"`
			SubmittedAt int64  `json:"submittedAt"`
		}
		identity, err := os.ReadFile(filepath.Join(path, "claim"))
		if err != nil || !readState(filepath.Join(path, "receipt.json"), &original) || !readState(filepath.Join(path, "public.json"), &public) ||
			original.Name != name || original.CredentialRef != proof.CredentialRef || original.Public != string(identity) ||
			original.Public != public.PublicID || original.Started != public.SubmittedAt || original.Started <= 0 || !validID.MatchString(original.Public) ||
			!route.validRemote(original.Remote) || len(original.State) == 0 || reserve(filepath.Join(path, "lookup"), []byte("query only")) != nil {
			return errRound
		}
		return deliver(ctx, route, &draft, path, nil, original, true, true)
	}
	if os.Mkdir(path, 0700) != nil || reserve(filepath.Join(path, "claim"), []byte(order.Public)) != nil {
		return errRound
	}
	return deliver(ctx, route, &draft, path, body, order, false, true)
}
