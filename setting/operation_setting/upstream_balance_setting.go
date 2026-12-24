package operation_setting

import (
	"fmt"
	"math"
	"net/mail"
	"net/url"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/config"
)

const (
	UpstreamBalanceOptionPrefix   = "upstream_balance_setting."
	UpstreamBalanceStateOptionKey = "upstream_balance_monitor.state"

	UpstreamBalanceProviderAuto    = "auto"
	UpstreamBalanceProviderNewAPI  = "new_api"
	UpstreamBalanceProviderSub2API = "sub2api"
	UpstreamBalanceProviderManual  = "manual"
	UpstreamBalanceProviderIgnore  = "ignore"

	DefaultUpstreamCheckIntervalMinutes = 30
	MinUpstreamCheckIntervalMinutes     = 5
	MaxUpstreamCheckIntervalMinutes     = 1440

	DefaultUpstreamAlertCooldownMinutes = 1440
	MaxUpstreamAlertCooldownMinutes     = 43200

	MaxUpstreamCNYThreshold = 100000000.0
	MaxUpstreamCNYRate      = 1000.0
)

type UpstreamBalanceSiteConfig struct {
	Name                  string   `json:"name"`
	ProviderType          string   `json:"provider_type"`
	CNYRate               *float64 `json:"cny_rate,omitempty"`
	ManualBalanceCNY      *float64 `json:"manual_balance_cny,omitempty"`
	ResetManualSpent      bool     `json:"reset_manual_spent,omitempty"`
	ExpectedManualVersion string   `json:"expected_manual_version,omitempty"`
	ReferenceTotalCNY     *float64 `json:"reference_total_cny,omitempty"`
	AlertEnabled          *bool    `json:"alert_enabled,omitempty"`
	MinBalanceCNY         *float64 `json:"min_balance_cny,omitempty"`
	MinPercent            *float64 `json:"min_percent,omitempty"`
	AccessToken           string   `json:"access_token,omitempty"`
	ClearAccessToken      bool     `json:"clear_access_token,omitempty"`
	HasAccessToken        bool     `json:"has_access_token,omitempty"`
	UserID                string   `json:"user_id,omitempty"`
	Note                  string   `json:"note,omitempty"`
}

type UpstreamBalanceChannelConfig struct {
	ProviderOverride      string   `json:"provider_override,omitempty"`
	CreditPerRequestCNY   *float64 `json:"credit_per_request_cny,omitempty"`
	ManualBalanceCNY      *float64 `json:"manual_balance_cny,omitempty"`
	ResetManualSpent      bool     `json:"reset_manual_spent,omitempty"`
	ExpectedManualVersion string   `json:"expected_manual_version,omitempty"`
	AlertEnabled          *bool    `json:"alert_enabled,omitempty"`
	MinBalanceCNY         *float64 `json:"min_balance_cny,omitempty"`
	MinPercent            *float64 `json:"min_percent,omitempty"`
	ReferenceTotalCNY     *float64 `json:"reference_total_cny,omitempty"`
	Note                  string   `json:"note,omitempty"`
}

type UpstreamBalanceSetting struct {
	Enabled              bool                                    `json:"enabled"`
	CheckIntervalMinutes int                                     `json:"check_interval_minutes"`
	AlertCooldownMinutes int                                     `json:"alert_cooldown_minutes"`
	NotifyEmails         string                                  `json:"notify_emails"`
	DefaultMinBalanceCNY *float64                                `json:"default_min_balance_cny"`
	DefaultMinPercent    *float64                                `json:"default_min_percent"`
	Sites                map[string]UpstreamBalanceSiteConfig    `json:"sites"`
	Channels             map[string]UpstreamBalanceChannelConfig `json:"channels"`
}

var upstreamBalanceSetting = UpstreamBalanceSetting{
	Enabled:              false,
	CheckIntervalMinutes: DefaultUpstreamCheckIntervalMinutes,
	AlertCooldownMinutes: DefaultUpstreamAlertCooldownMinutes,
	NotifyEmails:         "",
	DefaultMinBalanceCNY: nil,
	DefaultMinPercent:    nil,
	Sites:                map[string]UpstreamBalanceSiteConfig{},
	Channels:             map[string]UpstreamBalanceChannelConfig{},
}

func init() {
	config.GlobalConfig.Register("upstream_balance_setting", &upstreamBalanceSetting)
}

func GetUpstreamBalanceSettingSnapshot() UpstreamBalanceSetting {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	copied := upstreamBalanceSetting
	if upstreamBalanceSetting.DefaultMinBalanceCNY != nil {
		val := *upstreamBalanceSetting.DefaultMinBalanceCNY
		copied.DefaultMinBalanceCNY = &val
	}
	if upstreamBalanceSetting.DefaultMinPercent != nil {
		val := *upstreamBalanceSetting.DefaultMinPercent
		copied.DefaultMinPercent = &val
	}
	copied.Sites = cloneUpstreamBalanceSiteMap(upstreamBalanceSetting.Sites)
	copied.Channels = cloneUpstreamBalanceChannelMap(upstreamBalanceSetting.Channels)
	return copied.Normalized()
}

func EffectiveUSDExchangeRate() float64 {
	common.OptionMapRWMutex.RLock()
	rate := USDExchangeRate
	common.OptionMapRWMutex.RUnlock()
	if math.IsNaN(rate) || math.IsInf(rate, 0) || rate <= 0 {
		return 7.3
	}
	return rate
}

func NormalizeUpstreamSiteKey(rawURL string) string {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return ""
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return strings.TrimRight(trimmed, "/")
	}
	scheme := strings.ToLower(parsed.Scheme)
	host := strings.ToLower(parsed.Host)
	cleanPath := strings.TrimRight(parsed.Path, "/")
	for _, suffix := range []string{"/v1beta", "/v1"} {
		if strings.HasSuffix(strings.ToLower(cleanPath), suffix) {
			cleanPath = strings.TrimRight(cleanPath[:len(cleanPath)-len(suffix)], "/")
			break
		}
	}
	if cleanPath == "" {
		return scheme + "://" + host
	}
	return scheme + "://" + host + cleanPath
}

func ParseUpstreamNotifyEmails(raw string) ([]string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, nil
	}
	normalized := strings.NewReplacer(",", ";", "\n", ";", "\r", ";").Replace(trimmed)
	seen := make(map[string]struct{})
	result := make([]string, 0, 4)
	for part := range strings.SplitSeq(normalized, ";") {
		candidate := strings.TrimSpace(part)
		if candidate == "" {
			continue
		}
		parsed, err := mail.ParseAddress(candidate)
		if err != nil || strings.TrimSpace(parsed.Address) == "" || parsed.Address != candidate {
			return nil, common.NewMessage("Invalid notification email address: {{email}}", map[string]any{"email": candidate})
		}
		lower := strings.ToLower(candidate)
		if _, exists := seen[lower]; exists {
			continue
		}
		seen[lower] = struct{}{}
		result = append(result, candidate)
	}
	return result, nil
}

func cloneFloatPtr(source *float64) *float64 {
	if source == nil {
		return nil
	}
	val := *source
	return &val
}

func cloneBoolPtr(source *bool) *bool {
	if source == nil {
		return nil
	}
	val := *source
	return &val
}

func cloneUpstreamBalanceSiteMap(source map[string]UpstreamBalanceSiteConfig) map[string]UpstreamBalanceSiteConfig {
	result := make(map[string]UpstreamBalanceSiteConfig, len(source))
	for key, item := range source {
		result[key] = UpstreamBalanceSiteConfig{
			Name:              item.Name,
			ProviderType:      item.ProviderType,
			CNYRate:           cloneFloatPtr(item.CNYRate),
			ManualBalanceCNY:  cloneFloatPtr(item.ManualBalanceCNY),
			ResetManualSpent:  item.ResetManualSpent,
			ReferenceTotalCNY: cloneFloatPtr(item.ReferenceTotalCNY),
			AlertEnabled:      cloneBoolPtr(item.AlertEnabled),
			MinBalanceCNY:     cloneFloatPtr(item.MinBalanceCNY),
			MinPercent:        cloneFloatPtr(item.MinPercent),
			AccessToken:       item.AccessToken,
			ClearAccessToken:  item.ClearAccessToken,
			HasAccessToken:    item.HasAccessToken,
			UserID:            item.UserID,
			Note:              item.Note,
		}
	}
	return result
}

func cloneUpstreamBalanceChannelMap(source map[string]UpstreamBalanceChannelConfig) map[string]UpstreamBalanceChannelConfig {
	result := make(map[string]UpstreamBalanceChannelConfig, len(source))
	for key, item := range source {
		result[key] = UpstreamBalanceChannelConfig{
			ProviderOverride:    item.ProviderOverride,
			CreditPerRequestCNY: cloneFloatPtr(item.CreditPerRequestCNY),
			ManualBalanceCNY:    cloneFloatPtr(item.ManualBalanceCNY),
			ResetManualSpent:    item.ResetManualSpent,
			AlertEnabled:        cloneBoolPtr(item.AlertEnabled),
			MinBalanceCNY:       cloneFloatPtr(item.MinBalanceCNY),
			MinPercent:          cloneFloatPtr(item.MinPercent),
			ReferenceTotalCNY:   cloneFloatPtr(item.ReferenceTotalCNY),
			Note:                item.Note,
		}
	}
	return result
}

func normalizeUpstreamProviderType(raw string, allowEmpty bool) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case UpstreamBalanceProviderNewAPI:
		return UpstreamBalanceProviderNewAPI
	case UpstreamBalanceProviderSub2API:
		return UpstreamBalanceProviderSub2API
	case UpstreamBalanceProviderManual:
		return UpstreamBalanceProviderManual
	case UpstreamBalanceProviderIgnore:
		return UpstreamBalanceProviderIgnore
	case UpstreamBalanceProviderAuto:
		if allowEmpty {
			return ""
		}
		return UpstreamBalanceProviderAuto
	case "":
		if allowEmpty {
			return ""
		}
		return UpstreamBalanceProviderAuto
	default:
		return strings.ToLower(strings.TrimSpace(raw))
	}
}

func isValidUpstreamProviderType(raw string, allowEmpty bool) bool {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case UpstreamBalanceProviderNewAPI, UpstreamBalanceProviderSub2API, UpstreamBalanceProviderManual, UpstreamBalanceProviderIgnore:
		return true
	case UpstreamBalanceProviderAuto:
		return !allowEmpty
	case "":
		return true
	default:
		return false
	}
}

func (setting UpstreamBalanceSetting) Validate() error {
	if setting.CheckIntervalMinutes != 0 && (setting.CheckIntervalMinutes < MinUpstreamCheckIntervalMinutes || setting.CheckIntervalMinutes > MaxUpstreamCheckIntervalMinutes) {
		return common.NewMessage("Check interval must be between 5 and 1440 minutes")
	}
	if setting.AlertCooldownMinutes < 0 || setting.AlertCooldownMinutes > MaxUpstreamAlertCooldownMinutes {
		return common.NewMessage("Alert cooldown must be between 0 and 43200 minutes")
	}
	if _, err := ParseUpstreamNotifyEmails(setting.NotifyEmails); err != nil {
		return err
	}
	if err := validateOptionalAmount(setting.DefaultMinBalanceCNY, MaxUpstreamCNYThreshold, "Default minimum balance threshold must be between 0 and 100000000"); err != nil {
		return err
	}
	if err := validateOptionalPercent(setting.DefaultMinPercent, "Default minimum remaining percentage must be between 0 and 100"); err != nil {
		return err
	}
	for rawKey, site := range setting.Sites {
		if NormalizeUpstreamSiteKey(rawKey) == "" {
			return common.NewMessage("Site URL key cannot be empty")
		}
		if !isValidUpstreamProviderType(site.ProviderType, false) {
			return common.NewMessage("Invalid upstream provider type")
		}
		if site.CNYRate != nil && (math.IsNaN(*site.CNYRate) || math.IsInf(*site.CNYRate, 0) || *site.CNYRate <= 0 || *site.CNYRate > MaxUpstreamCNYRate) {
			return common.NewMessage("CNY exchange rate must be greater than 0 and no more than 1000")
		}
		if err := validateOptionalAmount(site.ManualBalanceCNY, MaxUpstreamCNYThreshold, "Manual balance must be between 0 and 100000000"); err != nil {
			return err
		}
		if err := validateOptionalAmount(site.ReferenceTotalCNY, MaxUpstreamCNYThreshold, "Reference total must be between 0 and 100000000"); err != nil {
			return err
		}
		if err := validateOptionalAmount(site.MinBalanceCNY, MaxUpstreamCNYThreshold, "Minimum balance threshold must be between 0 and 100000000"); err != nil {
			return err
		}
		if err := validateOptionalPercent(site.MinPercent, "Minimum remaining percentage must be between 0 and 100"); err != nil {
			return err
		}
	}
	for rawID, channel := range setting.Channels {
		channelID, err := strconv.Atoi(strings.TrimSpace(rawID))
		if err != nil || channelID <= 0 {
			return common.NewMessage("Invalid channel ID")
		}
		if !isValidUpstreamProviderType(channel.ProviderOverride, true) {
			return common.NewMessage("Invalid upstream provider type")
		}
		if price := channel.CreditPerRequestCNY; price != nil && (sanitizePositiveFloat(price, MaxUpstreamCNYThreshold) == nil || *price < 0.000001) {
			return common.NewMessage("Credit per request must be greater than 0 and no more than 100000000")
		}
		if err := validateOptionalAmount(channel.ManualBalanceCNY, MaxUpstreamCNYThreshold, "Manual balance must be between 0 and 100000000"); err != nil {
			return err
		}
		if err := validateOptionalAmount(channel.ReferenceTotalCNY, MaxUpstreamCNYThreshold, "Reference total must be between 0 and 100000000"); err != nil {
			return err
		}
		if err := validateOptionalAmount(channel.MinBalanceCNY, MaxUpstreamCNYThreshold, "Minimum balance threshold must be between 0 and 100000000"); err != nil {
			return err
		}
		if err := validateOptionalPercent(channel.MinPercent, "Minimum remaining percentage must be between 0 and 100"); err != nil {
			return err
		}
	}
	return nil
}

// IsSiteManualBalanceActive reports whether a site uses a manually entered balance
// that is automatically deducted by channel procurement costs.
func IsSiteManualBalanceActive(site UpstreamBalanceSiteConfig) bool {
	return site.ManualBalanceCNY != nil &&
		site.ProviderType != UpstreamBalanceProviderIgnore &&
		site.ProviderType != UpstreamBalanceProviderNewAPI &&
		site.ProviderType != UpstreamBalanceProviderSub2API
}

// IsChannelManualBalanceActive reports whether a channel uses an independent manually
// entered balance that is automatically deducted by channel procurement costs.
func IsChannelManualBalanceActive(site UpstreamBalanceSiteConfig, ch UpstreamBalanceChannelConfig) bool {
	return ch.ManualBalanceCNY != nil &&
		site.ProviderType != UpstreamBalanceProviderIgnore &&
		ch.ProviderOverride != UpstreamBalanceProviderIgnore &&
		ch.ProviderOverride != UpstreamBalanceProviderNewAPI &&
		ch.ProviderOverride != UpstreamBalanceProviderSub2API
}

// MayHaveManualBalance avoids a channel lookup only when no site or independent
// channel could require a receipt, even before the channel's URL is known.
func MayHaveManualBalance(channelID int) bool {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	if IsChannelManualBalanceActive(UpstreamBalanceSiteConfig{}, upstreamBalanceSetting.Channels[strconv.Itoa(channelID)]) {
		return true
	}
	for _, site := range upstreamBalanceSetting.Sites {
		if IsSiteManualBalanceActive(site) {
			return true
		}
	}
	return false
}

// ManualBalanceLimits returns cloned manual balance caps for the selected channel's
// shared site and independent channel overrides without copying access tokens.
func ManualBalanceLimits(siteKey string, channelID int) (siteLimit, channelLimit *float64) {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	site := upstreamBalanceSetting.Sites[siteKey]
	channel := upstreamBalanceSetting.Channels[strconv.Itoa(channelID)]
	if IsSiteManualBalanceActive(site) {
		siteLimit = cloneFloatPtr(site.ManualBalanceCNY)
	}
	if IsChannelManualBalanceActive(site, channel) {
		channelLimit = cloneFloatPtr(channel.ManualBalanceCNY)
	}
	return siteLimit, channelLimit
}

// ManualCreditPricing is independent of cash procurement and the customer tariff.
func ManualCreditPricing(siteKey string, channelID int) (perRequest *float64, rate float64) {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	channel := upstreamBalanceSetting.Channels[strconv.Itoa(channelID)]
	if custom := upstreamBalanceSetting.Sites[siteKey].CNYRate; custom != nil {
		rate = *custom
	} else {
		rate = USDExchangeRate
	}
	return cloneFloatPtr(channel.CreditPerRequestCNY), rate
}

func validateOptionalAmount(value *float64, maxValue float64, message string) error {
	if value == nil {
		return nil
	}
	if math.IsNaN(*value) || math.IsInf(*value, 0) || *value < 0 || *value > maxValue {
		return common.NewMessage(message)
	}
	return nil
}

func validateOptionalPercent(value *float64, message string) error {
	if value == nil {
		return nil
	}
	if math.IsNaN(*value) || math.IsInf(*value, 0) || *value < 0 || *value > 100 {
		return common.NewMessage(message)
	}
	return nil
}

func (setting UpstreamBalanceSetting) MergeSecrets(existing UpstreamBalanceSetting) UpstreamBalanceSetting {
	merged := setting
	merged.Sites = cloneUpstreamBalanceSiteMap(setting.Sites)
	for rawKey, site := range merged.Sites {
		siteKey := NormalizeUpstreamSiteKey(rawKey)
		if siteKey == "" {
			continue
		}
		if site.ClearAccessToken {
			site.AccessToken = ""
		} else if strings.TrimSpace(site.AccessToken) == "" {
			if prev, ok := existing.Sites[siteKey]; ok {
				site.AccessToken = prev.AccessToken
			}
		}
		site.ClearAccessToken = false
		site.HasAccessToken = strings.TrimSpace(site.AccessToken) != ""
		merged.Sites[rawKey] = site
	}
	return merged
}

func (setting UpstreamBalanceSetting) Normalized() UpstreamBalanceSetting {
	out := UpstreamBalanceSetting{
		Enabled:              setting.Enabled,
		CheckIntervalMinutes: setting.CheckIntervalMinutes,
		AlertCooldownMinutes: setting.AlertCooldownMinutes,
		NotifyEmails:         strings.TrimSpace(setting.NotifyEmails),
		DefaultMinBalanceCNY: sanitizeOptionalFloat(setting.DefaultMinBalanceCNY, 0, MaxUpstreamCNYThreshold),
		DefaultMinPercent:    sanitizeOptionalFloat(setting.DefaultMinPercent, 0, 100),
		Sites:                make(map[string]UpstreamBalanceSiteConfig, len(setting.Sites)),
		Channels:             make(map[string]UpstreamBalanceChannelConfig, len(setting.Channels)),
	}
	if out.CheckIntervalMinutes < MinUpstreamCheckIntervalMinutes || out.CheckIntervalMinutes > MaxUpstreamCheckIntervalMinutes {
		out.CheckIntervalMinutes = DefaultUpstreamCheckIntervalMinutes
	}
	if out.AlertCooldownMinutes < 0 || out.AlertCooldownMinutes > MaxUpstreamAlertCooldownMinutes {
		out.AlertCooldownMinutes = DefaultUpstreamAlertCooldownMinutes
	}
	if emails, err := ParseUpstreamNotifyEmails(out.NotifyEmails); err == nil {
		out.NotifyEmails = strings.Join(emails, "; ")
	}
	for rawKey, site := range setting.Sites {
		siteKey := NormalizeUpstreamSiteKey(rawKey)
		if siteKey == "" {
			continue
		}
		normalizedSite := UpstreamBalanceSiteConfig{
			Name:              strings.TrimSpace(site.Name),
			ProviderType:      normalizeUpstreamProviderType(site.ProviderType, false),
			CNYRate:           sanitizePositiveFloat(site.CNYRate, MaxUpstreamCNYRate),
			ManualBalanceCNY:  sanitizeOptionalFloat(site.ManualBalanceCNY, 0, MaxUpstreamCNYThreshold),
			ResetManualSpent:  false,
			ReferenceTotalCNY: sanitizePositiveFloat(site.ReferenceTotalCNY, MaxUpstreamCNYThreshold),
			AlertEnabled:      cloneBoolPtr(site.AlertEnabled),
			MinBalanceCNY:     sanitizeOptionalFloat(site.MinBalanceCNY, 0, MaxUpstreamCNYThreshold),
			MinPercent:        sanitizeOptionalFloat(site.MinPercent, 0, 100),
			AccessToken:       strings.TrimSpace(site.AccessToken),
			ClearAccessToken:  false,
			HasAccessToken:    strings.TrimSpace(site.AccessToken) != "",
			UserID:            strings.TrimSpace(site.UserID),
			Note:              strings.TrimSpace(site.Note),
		}
		if !isValidUpstreamProviderType(normalizedSite.ProviderType, false) {
			normalizedSite.ProviderType = UpstreamBalanceProviderAuto
		}
		out.Sites[siteKey] = normalizedSite
	}
	for rawID, channel := range setting.Channels {
		channelID, err := strconv.Atoi(strings.TrimSpace(rawID))
		if err != nil || channelID <= 0 {
			continue
		}
		normalizedChannel := UpstreamBalanceChannelConfig{
			ProviderOverride:    normalizeUpstreamProviderType(channel.ProviderOverride, true),
			CreditPerRequestCNY: sanitizePositiveFloat(channel.CreditPerRequestCNY, MaxUpstreamCNYThreshold),
			ManualBalanceCNY:    sanitizeOptionalFloat(channel.ManualBalanceCNY, 0, MaxUpstreamCNYThreshold),
			ResetManualSpent:    false,
			AlertEnabled:        cloneBoolPtr(channel.AlertEnabled),
			MinBalanceCNY:       sanitizeOptionalFloat(channel.MinBalanceCNY, 0, MaxUpstreamCNYThreshold),
			MinPercent:          sanitizeOptionalFloat(channel.MinPercent, 0, 100),
			ReferenceTotalCNY:   sanitizePositiveFloat(channel.ReferenceTotalCNY, MaxUpstreamCNYThreshold),
			Note:                strings.TrimSpace(channel.Note),
		}
		if !isValidUpstreamProviderType(normalizedChannel.ProviderOverride, true) {
			normalizedChannel.ProviderOverride = ""
		}
		out.Channels[strconv.Itoa(channelID)] = normalizedChannel
	}
	return out
}

func (setting UpstreamBalanceSetting) Redacted() UpstreamBalanceSetting {
	out := setting.Normalized()
	for key, site := range out.Sites {
		site.HasAccessToken = strings.TrimSpace(site.AccessToken) != ""
		site.AccessToken = ""
		site.ClearAccessToken = false
		site.ResetManualSpent = false
		out.Sites[key] = site
	}
	for key, ch := range out.Channels {
		ch.ResetManualSpent = false
		out.Channels[key] = ch
	}
	return out
}

func sanitizeOptionalFloat(value *float64, minValue, maxValue float64) *float64 {
	if value == nil || math.IsNaN(*value) || math.IsInf(*value, 0) || *value < minValue || *value > maxValue {
		return nil
	}
	v := *value
	return &v
}

func sanitizePositiveFloat(value *float64, maxValue float64) *float64 {
	if value == nil || math.IsNaN(*value) || math.IsInf(*value, 0) || *value <= 0 || *value > maxValue {
		return nil
	}
	v := *value
	return &v
}

func serializeFloatPtr(value *float64) string {
	if value == nil {
		return "null"
	}
	return strconv.FormatFloat(*value, 'f', -1, 64)
}

func (setting UpstreamBalanceSetting) ToOptionMap() (map[string]string, error) {
	cfg := setting.Normalized()
	sitesRaw, err := common.Marshal(cfg.Sites)
	if err != nil {
		return nil, fmt.Errorf("marshal upstream balance sites: %w", err)
	}
	channelsRaw, err := common.Marshal(cfg.Channels)
	if err != nil {
		return nil, fmt.Errorf("marshal upstream balance channels: %w", err)
	}
	return map[string]string{
		UpstreamBalanceOptionPrefix + "enabled":                 strconv.FormatBool(cfg.Enabled),
		UpstreamBalanceOptionPrefix + "check_interval_minutes":  strconv.Itoa(cfg.CheckIntervalMinutes),
		UpstreamBalanceOptionPrefix + "alert_cooldown_minutes":  strconv.Itoa(cfg.AlertCooldownMinutes),
		UpstreamBalanceOptionPrefix + "notify_emails":           cfg.NotifyEmails,
		UpstreamBalanceOptionPrefix + "default_min_balance_cny": serializeFloatPtr(cfg.DefaultMinBalanceCNY),
		UpstreamBalanceOptionPrefix + "default_min_percent":     serializeFloatPtr(cfg.DefaultMinPercent),
		UpstreamBalanceOptionPrefix + "sites":                   string(sitesRaw),
		UpstreamBalanceOptionPrefix + "channels":                string(channelsRaw),
	}, nil
}
