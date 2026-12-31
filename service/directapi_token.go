package service

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
)

// Management and inference have different origins. Only a dedicated, already
// authenticated management client may issue an explicitly bounded credential.
const (
	DirectAPIConsole       = "https://directapi.dealonhorizon.us"
	DirectAPIGateway       = "https://gateway.dealonhorizon.us"
	DirectAPIMuse          = "muse-video-2.0"
	DirectAPIMuseFast      = "muse-video-2.0-快速"
	DirectAPIMuseFastPrice = 0.055
	directAPIMuseMapping   = `{"` + DirectAPIMuseFast + `":"` + DirectAPIMuse + `"}`
)

type directAPIToken struct {
	ID                 int    `json:"id,omitempty"`
	Status             int    `json:"status,omitempty"`
	Name               string `json:"name"`
	Group              string `json:"group"`
	ModelLimits        string `json:"model_limits"`
	ModelLimitsEnabled bool   `json:"model_limits_enabled"`
	CrossGroupRetry    bool   `json:"cross_group_retry"`
	UnlimitedQuota     bool   `json:"unlimited_quota"`
	RemainQuota        int    `json:"remain_quota"`
	ExpiredTime        int64  `json:"expired_time"`
}

// DirectAPIMuseDraft is the isolated acceptance target for the sellable fast public model, not an enabled sale.
// Provisioning it separately keeps the existing Omni key and group untouched.
func DirectAPIMuseDraft(name string) model.Channel {
	return model.Channel{Type: constant.ChannelTypeTaskPlugin, Name: name, Models: DirectAPIMuseFast,
		Group: "「视频」特惠", BaseURL: common.GetPointer(DirectAPIGateway), TestModel: common.GetPointer(DirectAPIMuseFast),
		Priority: common.GetPointer(int64(20)), Status: common.ChannelStatusManuallyDisabled,
		ModelMapping: common.GetPointer(directAPIMuseMapping),
		Setting:      common.GetPointer(`{"upstream_group_name":"HOLO","upstream_group_ratio":1,"task_plugin_key":"holo-omni"}`)}
}

// ProvisionDirectAPIMuse verifies the exact operator-selected, disabled draft
// before issuance. BindDraft repeats the destination check under a DB lock.
func ProvisionDirectAPIMuse(ctx context.Context, management *http.Client, draft model.Channel, quota int, expires time.Time) error {
	client, err := NewDirectAPIMuseClient(management, quota, expires)
	if err != nil {
		return err
	}
	if draft.Id <= 0 {
		return errors.New("a reviewed draft is required")
	}
	stored, err := model.GetChannelById(draft.Id, true)
	if err != nil || stored.Key != "" || stored.ChannelInfo.IsMultiKey || stored.Group != draft.Group ||
		stored.Setting == nil || draft.Setting == nil || *stored.Setting != *draft.Setting ||
		stored.OtherSettings != draft.OtherSettings || stored.ParamOverride != nil || stored.HeaderOverride != nil {
		return errors.New("expected an empty disabled Muse draft")
	}
	if draft.GetModelMapping() != stored.GetModelMapping() {
		return errors.New("unexpected Muse draft mapping")
	}
	if err = validateMuseDestination(*stored, draft.Name); err != nil {
		return err
	}
	token, err := CreateUpstreamToken(ctx, client, draft.Name, "HOLO")
	if err != nil {
		return err
	}
	return token.BindDraft(*stored)
}

// NewDirectAPIMuseClient implements UpstreamClient.Issue for the HOLO pool.
// quota is the console's native quota, not CNY. No account credentials are
// accepted from a relay request or copied to the inference host.
func NewDirectAPIMuseClient(management *http.Client, quota int, expires time.Time) (*UpstreamClient, error) {
	if management == nil || quota <= 0 || expires.Unix() <= time.Now().Unix() {
		return nil, errors.New("a dedicated client, positive quota and expiry are required")
	}
	client := *management
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	if client.Timeout == 0 {
		client.Timeout = 30 * time.Second
	}
	unconfirmed := errors.New("unconfirmed DirectAPI token operation")
	request := func(ctx context.Context, method, path string, payload, result any) error {
		var body io.Reader
		if payload != nil {
			data, err := common.Marshal(payload)
			if err != nil {
				return unconfirmed
			}
			body = bytes.NewReader(data)
		}
		req, err := http.NewRequestWithContext(ctx, method, DirectAPIConsole+path, body)
		if err != nil {
			return unconfirmed
		}
		req.Header.Set("Content-Type", "application/json")
		res, err := client.Do(req)
		if err != nil {
			return unconfirmed
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			return unconfirmed
		}
		const limit = 1 << 20
		data, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
		var reply struct {
			Success bool              `json:"success"`
			Data    common.RawMessage `json:"data"`
		}
		if err != nil || len(data) > limit || common.Unmarshal(data, &reply) != nil || !reply.Success {
			return unconfirmed
		}
		if result != nil && common.Unmarshal(reply.Data, result) != nil {
			return unconfirmed
		}
		return nil
	}
	issue := func(ctx context.Context, name, group string) (UpstreamTokenReceipt, error) {
		var empty UpstreamTokenReceipt
		if group != "HOLO" || expires.Unix() <= time.Now().Unix() || strings.ContainsAny(name, "%_*") {
			return empty, unconfirmed
		}
		var existing struct {
			Total *int             `json:"total"`
			Items []directAPIToken `json:"items"`
		}
		if request(ctx, http.MethodGet, "/api/token/search?keyword="+url.QueryEscape(name), nil, &existing) != nil ||
			existing.Total == nil || *existing.Total != 0 || len(existing.Items) != 0 {
			return empty, unconfirmed
		}
		want := directAPIToken{Name: name, Group: group, ModelLimits: DirectAPIMuse, ModelLimitsEnabled: true,
			RemainQuota: quota, ExpiredTime: expires.Unix()}
		// Some New API versions return only success. Never issue again on a
		// lost acknowledgement: read the unique reserved name exactly once.
		if request(ctx, http.MethodPost, "/api/token/", want, nil) != nil {
			return empty, unconfirmed
		}
		var found struct {
			Total int              `json:"total"`
			Items []directAPIToken `json:"items"`
		}
		if request(ctx, http.MethodGet, "/api/token/search?keyword="+url.QueryEscape(name), nil, &found) != nil ||
			found.Total != 1 || len(found.Items) != 1 || found.Items[0].ID <= 0 {
			return empty, unconfirmed
		}
		want.ID, want.Status = found.Items[0].ID, 1
		if found.Items[0] != want {
			return empty, unconfirmed
		}
		var issued struct {
			Key string `json:"key"`
		}
		if request(ctx, http.MethodPost, "/api/token/"+strconv.Itoa(want.ID)+"/key", nil, &issued) != nil || strings.TrimPrefix(issued.Key, "sk-") == "" {
			return empty, unconfirmed
		}
		return UpstreamTokenReceipt{Origin: DirectAPIGateway, Name: name, Group: group,
			Model: DirectAPIMuse, Key: "sk-" + strings.TrimPrefix(issued.Key, "sk-")}, nil
	}
	return &UpstreamClient{Origin: DirectAPIGateway, Issue: issue, model: DirectAPIMuse, expires: expires.Unix()}, nil
}
