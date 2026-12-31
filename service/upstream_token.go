package service

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
)

// UpstreamClient issues a single credential through the provider's authorized
// management surface. Issue belongs to the authenticated adapter (including
// interactive consoles); it must never use an inference key as management auth.
type UpstreamClient struct {
	Origin string
	Issue  func(ctx context.Context, name, group string) (UpstreamTokenReceipt, error)
	// A scoped adapter pins an exact upstream model. Unscoped providers retain
	// their original same-origin behavior.
	model   string
	expires int64
}

// UpstreamTokenReceipt is the provider's acknowledgement, not a login session.
type UpstreamTokenReceipt struct {
	Origin string
	Name   string
	Group  string
	Model  string `json:",omitempty"`
	Key    string `json:"-"`
}

func (UpstreamTokenReceipt) Format(s fmt.State, _ rune) { _, _ = s.Write([]byte("[redacted]")) }

// UpstreamToken can only be consumed by a matching, disabled channel draft.
type UpstreamToken struct {
	receipt UpstreamTokenReceipt
	expires int64
}

func (UpstreamToken) Format(s fmt.State, _ rune) { _, _ = s.Write([]byte("[redacted]")) }

// CreateUpstreamToken never retries an ambiguous issuance. Check the provider
// by the reserved name before requesting another token after an error.
func CreateUpstreamToken(ctx context.Context, client *UpstreamClient, name string, group string) (*UpstreamToken, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if client == nil || client.Issue == nil || strings.TrimSpace(name) == "" || strings.TrimSpace(group) == "" ||
		name != strings.TrimSpace(name) || group != strings.TrimSpace(group) || strings.ContainsAny(name+group, "\r\n\x00") ||
		utf8.RuneCountInString(name) > 50 || utf8.RuneCountInString(group) > 64 {
		return nil, errors.New("invalid upstream token request")
	}
	u, err := url.Parse(client.Origin)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || client.Origin != "https://"+u.Host {
		return nil, errors.New("invalid management origin")
	}
	receipt, err := client.Issue(ctx, name, group)
	// Provider errors and response bodies can include the freshly issued secret.
	if err != nil {
		return nil, errors.New("issuance unconfirmed; check the reserved name before retrying")
	}
	if receipt.Origin != client.Origin || receipt.Name != name || receipt.Group != group || receipt.Model != client.model || receipt.Key == "" ||
		strings.ContainsAny(receipt.Key, " \t\r\n\x00*…") {
		return nil, errors.New("provider returned an invalid or mismatched credential")
	}
	return &UpstreamToken{receipt: receipt, expires: client.expires}, nil
}

func validateMuseDestination(draft model.Channel, name string) error {
	var settings dto.ChannelSettings
	var other dto.ChannelOtherSettings
	if draft.Type != constant.ChannelTypeTaskPlugin || draft.Models != DirectAPIMuseFast || draft.GetModelMapping() != directAPIMuseMapping ||
		draft.Status != common.ChannelStatusManuallyDisabled || draft.Name != name || draft.GetBaseURL() != DirectAPIGateway ||
		draft.TestModel == nil || *draft.TestModel != DirectAPIMuseFast || draft.Setting == nil ||
		common.UnmarshalJsonStr(*draft.Setting, &settings) != nil || settings.TaskPluginKey != "holo-omni" ||
		settings.PassThroughBodyEnabled || len(settings.RequestPlugins)+len(settings.TaskExtendPluginKeys) != 0 ||
		settings.Proxy != "" || settings.TLSInsecureSkipVerify || settings.UpstreamGroupName != "HOLO" ||
		settings.UpstreamGroupRatio == nil || *settings.UpstreamGroupRatio != 1 ||
		(draft.OtherSettings != "" && common.UnmarshalJsonStr(draft.OtherSettings, &other) != nil) ||
		other.UpstreamModelUpdateAutoSyncEnabled {
		return errors.New("unexpected scoped credential destination")
	}
	return nil
}

// BindDraft cannot switch suppliers, edit an already bound credential, or
// enable traffic. The locked model operation validates the pricing group.
func (t *UpstreamToken) BindDraft(draft model.Channel) error {
	if t == nil || t.receipt.Key == "" || t.receipt.Origin != draft.GetBaseURL() ||
		(t.expires != 0 && t.expires <= time.Now().Unix()) {
		return errors.New("unexpected or expired credential destination")
	}
	if t.receipt.Model != "" {
		if err := validateMuseDestination(draft, t.receipt.Name); err != nil {
			return err
		}
	}
	if err := model.BindUpstreamToken(draft.Id, draft, t.receipt.Group, t.receipt.Key); err != nil {
		return errors.New("credential was not confirmed on the expected disabled draft")
	}
	t.receipt = UpstreamTokenReceipt{}
	return nil
}
