package service

import (
	"encoding/json"
	"fmt"
	"html"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

type AdminEmailTone string

const (
	AdminEmailToneWarning  AdminEmailTone = "warning"
	AdminEmailToneCritical AdminEmailTone = "critical"
	AdminEmailToneInfo     AdminEmailTone = "info"
	AdminEmailToneSuccess  AdminEmailTone = "success"
)

type AdminEmailKPI struct {
	Label string
	Value string
	Tone  AdminEmailTone
}

type AdminMonitorEmailSpec struct {
	Lang       string
	Tone       AdminEmailTone
	Badge      string
	Title      string
	Lead       string
	CheckedAt  time.Time
	KPIs       []AdminEmailKPI
	BodyHTML   string
	ActionText string
	ActionPath string
	FooterNote string
}

type ChannelErrorSummary struct {
	Category   string
	BadgeTone  AdminEmailTone
	ShortCause string
	StatusCode string
}

type ChannelAlertDigestItem struct {
	ChannelID       int
	ChannelName     string
	Groups          []string
	Reason          string
	DisabledAt      int64
	DisabledFor     time.Duration
	UncoveredModels []string
}

type UpstreamModelUpdateChannelItem struct {
	ChannelName string
	AddCount    int
	RemoveCount int
}

type UpstreamModelUpdateEmailData struct {
	CheckedChannels     int
	ChangedChannels     int
	DetectedAddModels   int
	DetectedRemoveCount int
	AutoAddedModels     int
	FailedChannelIDs    []int
	ChannelSummaries    []UpstreamModelUpdateChannelItem
	AddModelSamples     []string
	RemoveModelSamples  []string
}

var (
	htmlTagPattern    = regexp.MustCompile(`(?s)<script.*?</script>|<style.*?</style>|<[^>]+>`)
	htmlTitlePattern  = regexp.MustCompile(`(?is)<title[^>]*>(.*?)</title>`)
	statusCodePattern = regexp.MustCompile(`(?i)(?:status(?:\s*code)?|http(?:\s*status)?|code)\s*[:=#]?\s*(\d{3})|\((\d{3})\)`)
	whitespacePattern = regexp.MustCompile(`\s+`)
)

func isChineseLang(lang string) bool {
	normalized := strings.ToLower(strings.TrimSpace(lang))
	if normalized == "" {
		normalized = strings.ToLower(strings.TrimSpace(common.DefaultLanguage))
	}
	return normalized == "" || strings.HasPrefix(normalized, "zh")
}

func adminEmailSystemMeta() (systemName string, serverAddress string, logoURL string) {
	systemName = strings.TrimSpace(common.SystemName)
	if systemName == "" {
		systemName = "MagiRouter"
	}
	common.OptionMapRWMutex.RLock()
	serverAddress = strings.TrimRight(strings.TrimSpace(common.OptionMap["ServerAddress"]), "/")
	common.OptionMapRWMutex.RUnlock()

	if serverAddress != "" {
		logoURL = serverAddress + "/magirouter-logo.png"
	} else {
		logoURL = "https://magirouter.com/magirouter-logo.png"
	}
	return systemName, serverAddress, logoURL
}

func formatBeijingTime(ts time.Time) string {
	if ts.IsZero() {
		ts = time.Now()
	}
	return ts.In(operation_setting.BusinessLocation()).Format("2006-01-02 15:04") + " (北京时间)"
}

func formatDurationHuman(d time.Duration, zh bool) string {
	if d < 0 {
		d = 0
	}
	totalMinutes := int(d.Minutes())
	if totalMinutes < 1 {
		if zh {
			return "刚刚"
		}
		return "just now"
	}
	hours := totalMinutes / 60
	minutes := totalMinutes % 60
	if hours == 0 {
		if zh {
			return fmt.Sprintf("%d 分钟", minutes)
		}
		return fmt.Sprintf("%dm", minutes)
	}
	if hours >= 24 {
		days := hours / 24
		remHours := hours % 24
		if zh {
			if remHours == 0 {
				return fmt.Sprintf("%d 天", days)
			}
			return fmt.Sprintf("%d 天 %d 小时", days, remHours)
		}
		if remHours == 0 {
			return fmt.Sprintf("%dd", days)
		}
		return fmt.Sprintf("%dd %dh", days, remHours)
	}
	if minutes == 0 {
		if zh {
			return fmt.Sprintf("%d 小时", hours)
		}
		return fmt.Sprintf("%dh", hours)
	}
	if zh {
		return fmt.Sprintf("%d 小时 %d 分", hours, minutes)
	}
	return fmt.Sprintf("%dh %dm", hours, minutes)
}

func formatMinutesLabel(minutes int, zh bool) string {
	if minutes <= 0 {
		if zh {
			return "即时"
		}
		return "immediate"
	}
	if minutes%60 == 0 {
		hours := minutes / 60
		if zh {
			return fmt.Sprintf("%d 小时", hours)
		}
		return fmt.Sprintf("%dh", hours)
	}
	if zh {
		return fmt.Sprintf("%d 分钟", minutes)
	}
	return fmt.Sprintf("%dm", minutes)
}

func badgeColors(tone AdminEmailTone) (bg string, fg string, border string) {
	switch tone {
	case AdminEmailToneCritical:
		return "#FEF2F2", "#B91C1C", "#FECACA"
	case AdminEmailToneWarning:
		return "#FFFBEB", "#B45309", "#FDE68A"
	case AdminEmailToneSuccess:
		return "#ECFDF5", "#047857", "#A7F3D0"
	default:
		return "#F3F4F6", "#374151", "#E5E7EB"
	}
}

func kpiValueColor(tone AdminEmailTone) string {
	switch tone {
	case AdminEmailToneCritical:
		return "#DC2626"
	case AdminEmailToneWarning:
		return "#D97706"
	case AdminEmailToneSuccess:
		return "#059669"
	default:
		return "#111827"
	}
}

func truncateRunes(input string, maxRunes int) string {
	if maxRunes <= 0 || utf8.RuneCountInString(input) <= maxRunes {
		return input
	}
	runes := []rune(input)
	if maxRunes <= 1 {
		return string(runes[:maxRunes])
	}
	return strings.TrimSpace(string(runes[:maxRunes-1])) + "…"
}

func extractJSONErrorMessage(raw string) string {
	start := strings.IndexByte(raw, '{')
	end := strings.LastIndexByte(raw, '}')
	if start < 0 || end <= start {
		return ""
	}
	snippet := raw[start : end+1]
	var payload map[string]any
	if err := json.Unmarshal([]byte(snippet), &payload); err != nil {
		return ""
	}
	if errObj, ok := payload["error"].(map[string]any); ok {
		if msg, ok := errObj["message"].(string); ok && strings.TrimSpace(msg) != "" {
			return strings.TrimSpace(msg)
		}
		if code, ok := errObj["code"].(string); ok && strings.TrimSpace(code) != "" {
			return strings.TrimSpace(code)
		}
	}
	if errStr, ok := payload["error"].(string); ok && strings.TrimSpace(errStr) != "" {
		return strings.TrimSpace(errStr)
	}
	for _, key := range []string{"message", "msg", "detail", "error_description"} {
		if val, ok := payload[key].(string); ok && strings.TrimSpace(val) != "" {
			return strings.TrimSpace(val)
		}
	}
	return ""
}

func cleanRawErrorText(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if extracted := extractJSONErrorMessage(trimmed); extracted != "" {
		trimmed = extracted
	}
	if strings.Contains(trimmed, "<html") || strings.Contains(trimmed, "<HTML") || strings.Contains(trimmed, "<!DOCTYPE") || strings.Contains(trimmed, "<body") {
		if matches := htmlTitlePattern.FindStringSubmatch(trimmed); len(matches) > 1 {
			title := strings.TrimSpace(html.UnescapeString(matches[1]))
			if title != "" {
				trimmed = title
			}
		}
		trimmed = htmlTagPattern.ReplaceAllString(trimmed, " ")
	}
	trimmed = html.UnescapeString(trimmed)
	trimmed = whitespacePattern.ReplaceAllString(trimmed, " ")
	trimmed = strings.TrimSpace(trimmed)
	return truncateRunes(trimmed, 130)
}

func SummarizeChannelError(rawReason string, zh bool) ChannelErrorSummary {
	raw := strings.TrimSpace(rawReason)
	lower := strings.ToLower(raw)

	statusCode := ""
	if matches := statusCodePattern.FindStringSubmatch(raw); len(matches) >= 3 {
		if matches[1] != "" {
			statusCode = matches[1]
		} else if matches[2] != "" {
			statusCode = matches[2]
		}
	}

	cleaned := cleanRawErrorText(raw)
	if cleaned == "" {
		if zh {
			cleaned = "上游请求失败，系统已自动隔离"
		} else {
			cleaned = "Upstream request failed; channel auto-disabled"
		}
	}

	pick := func(zhLabel, enLabel string, tone AdminEmailTone) ChannelErrorSummary {
		label := enLabel
		if zh {
			label = zhLabel
		}
		if statusCode != "" && !strings.Contains(label, statusCode) {
			label = fmt.Sprintf("%s (%s)", label, statusCode)
		}
		return ChannelErrorSummary{
			Category:   label,
			BadgeTone:  tone,
			ShortCause: cleaned,
			StatusCode: statusCode,
		}
	}

	switch {
	case strings.Contains(lower, strings.ToLower(model.ChannelStatusReasonPluginNeedsLogin)) ||
		strings.Contains(lower, strings.ToLower(model.ChannelStatusReasonPluginLoginRequired)) ||
		strings.Contains(lower, "plugin_needs_login"):
		if zh {
			cleaned = "插件登录态已失效，需重新授权登录"
		}
		return pick("需重新登录", "Login Required", AdminEmailToneCritical)

	case strings.Contains(lower, strings.ToLower(model.ChannelStatusReasonAllKeysDisabled)) ||
		strings.Contains(lower, "all_keys_disabled"):
		if zh {
			cleaned = "该多密钥渠道下所有密钥均已失效"
		}
		return pick("全部密钥失效", "All Keys Disabled", AdminEmailToneCritical)

	case strings.Contains(lower, "insufficient balance") ||
		strings.Contains(lower, "quota") ||
		strings.Contains(lower, "balance") ||
		strings.Contains(lower, "credit") ||
		strings.Contains(lower, "billing") ||
		strings.Contains(lower, "余额") ||
		strings.Contains(lower, "额度"):
		return pick("余额/额度不足", "Balance / Quota", AdminEmailToneCritical)

	case statusCode == "401" || statusCode == "403" ||
		strings.Contains(lower, "invalid_api_key") ||
		strings.Contains(lower, "invalid api key") ||
		strings.Contains(lower, "unauthorized") ||
		strings.Contains(lower, "authentication") ||
		strings.Contains(lower, "forbidden") ||
		strings.Contains(lower, "permission") ||
		strings.Contains(lower, "revoked") ||
		strings.Contains(lower, "expired") ||
		strings.Contains(lower, "suspended") ||
		strings.Contains(lower, "banned") ||
		strings.Contains(lower, "account_deactivated") ||
		strings.Contains(lower, "account_disabled"):
		return pick("鉴权/密钥失效", "Auth / Key Error", AdminEmailToneCritical)

	case statusCode == "429" || strings.Contains(lower, "rate limit") || strings.Contains(lower, "too many requests"):
		return pick("触发限流", "Rate Limited", AdminEmailToneWarning)

	case strings.Contains(lower, "response time") || strings.Contains(lower, "响应时间") ||
		strings.Contains(lower, "timeout") || strings.Contains(lower, "deadline exceeded") ||
		statusCode == "408" || statusCode == "504":
		return pick("上游响应超时", "Upstream Timeout", AdminEmailToneWarning)

	case strings.Contains(lower, "consecutive upstream failures"):
		return pick("连续失败熔断", "Consecutive Failures", AdminEmailToneWarning)

	case strings.HasPrefix(statusCode, "5") ||
		strings.Contains(lower, "bad gateway") ||
		strings.Contains(lower, "service unavailable") ||
		strings.Contains(lower, "internal server error"):
		return pick("上游服务异常", "Upstream 5xx", AdminEmailToneWarning)

	case strings.Contains(lower, "connection refused") ||
		strings.Contains(lower, "eof") ||
		strings.Contains(lower, "reset by peer") ||
		strings.Contains(lower, "no such host") ||
		strings.Contains(lower, "tls"):
		return pick("网络连接异常", "Network Error", AdminEmailToneWarning)

	default:
		return pick("上游异常", "Upstream Error", AdminEmailToneWarning)
	}
}

func RenderAdminMonitorEmail(spec AdminMonitorEmailSpec) string {
	zh := isChineseLang(spec.Lang)
	systemName, serverAddress, logoURL := adminEmailSystemMeta()
	badgeBg, badgeFg, badgeBorder := badgeColors(spec.Tone)
	timeLabel := formatBeijingTime(spec.CheckedAt)

	var b strings.Builder
	b.WriteString(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><meta name="format-detection" content="telephone=no,date=no,address=no,email=no">`)
	b.WriteString(`<style type="text/css">`)
	b.WriteString(`body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}`)
	b.WriteString(`img{border:0;outline:none;text-decoration:none;}`)
	b.WriteString(`.mr-logo{width:26px!important;height:26px!important;max-width:26px!important;min-width:26px!important;}`)
	b.WriteString(`a[x-apple-data-detectors],#MessageViewBody a,u+#body a{color:inherit!important;text-decoration:none!important;font-size:inherit!important;font-family:inherit!important;font-weight:inherit!important;line-height:inherit!important;}`)
	b.WriteString(`@media only screen and (max-width:600px){`)
	b.WriteString(`.mr-outer{padding:12px 8px!important;}`)
	b.WriteString(`.mr-pad{padding-left:16px!important;padding-right:16px!important;}`)
	b.WriteString(`.mr-title{font-size:17px!important;}`)
	b.WriteString(`.mr-kpi-col{width:50%!important;max-width:50%!important;min-width:0!important;}`)
	b.WriteString(`.mr-kpi-col-full{width:100%!important;max-width:100%!important;min-width:0!important;}`)
	b.WriteString(`.mr-btn{display:block!important;text-align:center!important;}`)
	b.WriteString(`}</style></head>`)
	b.WriteString(`<body id="body" style="margin:0;padding:0;background-color:#F6F7F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;color:#111827;">`)
	b.WriteString(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" class="mr-outer" style="background-color:#F6F7F9;padding:24px 12px;">`)
	b.WriteString(`<tr><td align="center">`)
	b.WriteString(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:680px;background-color:#FFFFFF;border:1px solid #E5E7EB;border-radius:12px;overflow:hidden;">`)

	// Brand top bar
	b.WriteString(`<tr><td style="height:4px;background-color:#FA4028;font-size:0;line-height:0;">&nbsp;</td></tr>`)

	// Header with Logo + Badge
	b.WriteString(`<tr><td class="mr-pad" style="padding:20px 24px 16px;border-bottom:1px solid #F3F4F6;">`)
	b.WriteString(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>`)
	b.WriteString(`<td width="34" style="width:34px;vertical-align:middle;padding-right:8px;">`)
	b.WriteString(fmt.Sprintf(
		`<img class="mr-logo" src="%s" alt="%s" width="26" height="26" style="display:block;width:26px;height:26px;max-width:26px;min-width:26px;border:0;outline:none;text-decoration:none;border-radius:6px;font-size:14px;font-weight:700;color:#111827;" />`,
		html.EscapeString(logoURL),
		html.EscapeString(systemName),
	))
	b.WriteString(`</td>`)
	b.WriteString(fmt.Sprintf(`<td style="vertical-align:middle;"><span style="font-size:15px;font-weight:700;color:#111827;letter-spacing:-0.01em;">%s</span></td>`, html.EscapeString(systemName)))
	b.WriteString(`<td align="right" style="vertical-align:middle;white-space:nowrap;">`)
	if spec.Badge != "" {
		b.WriteString(fmt.Sprintf(
			`<span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap;background-color:%s;color:%s;border:1px solid %s;">%s</span>`,
			badgeBg, badgeFg, badgeBorder, html.EscapeString(spec.Badge),
		))
	}
	b.WriteString(`</td></tr></table>`)
	b.WriteString(fmt.Sprintf(`<h1 class="mr-title" style="margin:14px 0 6px;font-size:19px;line-height:1.35;font-weight:700;color:#111827;">%s</h1>`, html.EscapeString(spec.Title)))
	if spec.Lead != "" {
		b.WriteString(fmt.Sprintf(`<p style="margin:0 0 6px;font-size:14px;line-height:1.6;color:#4B5563;">%s</p>`, html.EscapeString(spec.Lead)))
	}
	b.WriteString(fmt.Sprintf(`<div style="font-size:12px;color:#9CA3AF;"><span style="color:#9CA3AF;text-decoration:none;">%s</span></div>`, html.EscapeString(timeLabel)))
	b.WriteString(`</td></tr>`)

	// KPI Metric Strip (4-col on desktop, fluid 2x2 grid on mobile)
	if len(spec.KPIs) > 0 {
		b.WriteString(`<tr><td class="mr-pad" style="padding:16px 24px 4px;">`)
		b.WriteString(`<div style="font-size:0;line-height:0;margin:0 -4px;">`)
		count := len(spec.KPIs)
		desktopWidth := "25%"
		switch count {
		case 1:
			desktopWidth = "100%"
		case 2:
			desktopWidth = "50%"
		case 3:
			desktopWidth = "33.33%"
		}
		for idx, kpi := range spec.KPIs {
			valColor := kpiValueColor(kpi.Tone)
			colClass := "mr-kpi-col"
			if count == 1 || (count == 3 && idx == count-1) {
				colClass = "mr-kpi-col-full"
			}
			b.WriteString(fmt.Sprintf(
				`<div class="%s" style="display:inline-block;vertical-align:top;width:%s;min-width:136px;max-width:100%%;box-sizing:border-box;padding:4px;">`+
					`<div style="background-color:#F9FAFB;border:1px solid #E5E7EB;border-radius:8px;padding:10px 12px;text-align:left;">`+
					`<div style="font-size:11px;line-height:1.35;color:#6B7280;margin-bottom:4px;">%s</div>`+
					`<div style="font-size:17px;font-weight:700;color:%s;line-height:1.25;word-break:break-word;">%s</div>`+
					`</div></div>`,
				colClass,
				desktopWidth,
				html.EscapeString(kpi.Label),
				valColor,
				html.EscapeString(kpi.Value),
			))
		}
		b.WriteString(`</div></td></tr>`)
	}

	// Main Body
	if spec.BodyHTML != "" {
		b.WriteString(`<tr><td class="mr-pad" style="padding:14px 24px 8px;">`)
		b.WriteString(spec.BodyHTML)
		b.WriteString(`</td></tr>`)
	}

	// CTA Button
	if spec.ActionText != "" && serverAddress != "" {
		actionURL := serverAddress + spec.ActionPath
		b.WriteString(`<tr><td class="mr-pad" style="padding:12px 24px 20px;">`)
		b.WriteString(fmt.Sprintf(
			`<a class="mr-btn" href="%s" style="display:inline-block;padding:10px 18px;background-color:#111827;color:#FFFFFF;font-size:13px;font-weight:600;text-decoration:none;border-radius:8px;">%s</a>`,
			html.EscapeString(actionURL),
			html.EscapeString(spec.ActionText),
		))
		b.WriteString(`</td></tr>`)
	}

	// Footer
	footerText := spec.FooterNote
	if footerText == "" {
		if zh {
			footerText = fmt.Sprintf("此邮件由 %s 监测系统自动发送，系统已对异常渠道执行自动隔离保护。", systemName)
		} else {
			footerText = fmt.Sprintf("Sent automatically by %s monitoring. Unhealthy channels are isolated automatically.", systemName)
		}
	}
	b.WriteString(`<tr><td class="mr-pad" style="padding:14px 24px;background-color:#F9FAFB;border-top:1px solid #F3F4F6;font-size:12px;line-height:1.5;color:#6B7280;">`)
	b.WriteString(html.EscapeString(footerText))
	b.WriteString(`</td></tr>`)

	b.WriteString(`</table></td></tr></table></body></html>`)
	return b.String()
}

func renderChannelItemsTableHTML(items []ChannelAlertDigestItem, zh bool) string {
	var b strings.Builder
	for _, item := range items {
		errSummary := SummarizeChannelError(item.Reason, zh)
		catBg, catFg, catBorder := badgeColors(errSummary.BadgeTone)

		durationText := formatDurationHuman(item.DisabledFor, zh)
		groupText := strings.Join(item.Groups, ", ")
		if groupText == "" {
			groupText = "-"
		}

		metaLine := fmt.Sprintf("#%d · %s", item.ChannelID, truncateRunes(groupText, 36))
		if item.DisabledFor > 0 {
			if zh {
				metaLine = fmt.Sprintf("#%d · %s · 持续 %s", item.ChannelID, truncateRunes(groupText, 30), durationText)
			} else {
				metaLine = fmt.Sprintf("#%d · %s · %s", item.ChannelID, truncateRunes(groupText, 30), durationText)
			}
		}

		var backupBadge string
		var uncoveredBlock string
		if len(item.UncoveredModels) > 0 {
			sample := strings.Join(item.UncoveredModels[:min(len(item.UncoveredModels), 3)], ", ")
			if len(item.UncoveredModels) > 3 {
				sample += fmt.Sprintf(" +%d", len(item.UncoveredModels)-3)
			}
			if zh {
				backupBadge = `<span style="display:inline-block;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:600;background:#FEF2F2;color:#B91C1C;border:1px solid #FECACA;margin-bottom:4px;">无备用渠道</span>`
				uncoveredBlock = fmt.Sprintf(
					`<div style="margin-top:8px;padding:7px 10px;border-radius:6px;background-color:#FEF2F2;border:1px solid #FEE2E2;font-size:12px;line-height:1.5;color:#991B1B;word-break:break-word;overflow-wrap:anywhere;"><strong>无备用兜底：</strong>%s</div>`,
					html.EscapeString(sample),
				)
			} else {
				backupBadge = `<span style="display:inline-block;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:600;background:#FEF2F2;color:#B91C1C;border:1px solid #FECACA;margin-bottom:4px;">No backup</span>`
				uncoveredBlock = fmt.Sprintf(
					`<div style="margin-top:8px;padding:7px 10px;border-radius:6px;background-color:#FEF2F2;border:1px solid #FEE2E2;font-size:12px;line-height:1.5;color:#991B1B;word-break:break-word;overflow-wrap:anywhere;"><strong>Uncovered:</strong> %s</div>`,
					html.EscapeString(sample),
				)
			}
		} else {
			if zh {
				backupBadge = `<span style="display:inline-block;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:600;background:#ECFDF5;color:#047857;border:1px solid #A7F3D0;margin-bottom:4px;">有备用兜底</span>`
			} else {
				backupBadge = `<span style="display:inline-block;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:600;background:#ECFDF5;color:#047857;border:1px solid #A7F3D0;margin-bottom:4px;">Backup active</span>`
			}
		}

		b.WriteString(fmt.Sprintf(
			`<div style="border:1px solid #E5E7EB;border-radius:10px;padding:12px 14px;margin-bottom:10px;background-color:#FFFFFF;">`+
				`<div style="font-size:14px;font-weight:700;color:#111827;line-height:1.4;word-break:break-word;">%s</div>`+
				`<div style="font-size:12px;color:#6B7280;margin-top:2px;line-height:1.4;word-break:break-word;">%s</div>`+
				`<div style="margin-top:8px;line-height:1.7;">`+
				`<span style="display:inline-block;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:600;background:%s;color:%s;border:1px solid %s;margin-right:6px;margin-bottom:4px;">%s</span>`+
				`%s`+
				`</div>`+
				`%s`+
				`<div style="margin-top:8px;padding:8px 10px;border-radius:6px;background-color:#F9FAFB;border:1px solid #F3F4F6;font-size:12px;line-height:1.55;color:#374151;word-break:break-word;overflow-wrap:anywhere;">%s</div>`+
				`</div>`,
			html.EscapeString(item.ChannelName),
			html.EscapeString(metaLine),
			catBg, catFg, catBorder, html.EscapeString(errSummary.Category),
			backupBadge,
			uncoveredBlock,
			html.EscapeString(errSummary.ShortCause),
		))
	}
	return b.String()
}

func RenderChannelAlertDigestEmail(lang string, items []ChannelAlertDigestItem, graceMinutes int, cooldownMinutes int, now time.Time) (subject, plainText, htmlBody string) {
	zh := isChineseLang(lang)
	systemName, _, _ := adminEmailSystemMeta()

	uncoveredChannels := 0
	var maxDuration time.Duration
	for _, item := range items {
		if len(item.UncoveredModels) > 0 {
			uncoveredChannels++
		}
		if item.DisabledFor > maxDuration {
			maxDuration = item.DisabledFor
		}
	}

	tone := AdminEmailToneWarning
	if uncoveredChannels > 0 {
		tone = AdminEmailToneCritical
	}

	if zh {
		subject = fmt.Sprintf("[%s] 渠道异常监测汇总（%d 个渠道持续自动禁用）", systemName, len(items))
	} else {
		subject = fmt.Sprintf("[%s] Channel Health Digest (%d channel(s) remain auto-disabled)", systemName, len(items))
	}

	var textBuilder strings.Builder
	if zh {
		textBuilder.WriteString(fmt.Sprintf("以下 %d 个渠道已持续处于自动禁用状态（超过 %s 观察期未自动恢复），系统已自动将其下架隔离：\n", len(items), formatMinutesLabel(graceMinutes, true)))
	} else {
		textBuilder.WriteString(fmt.Sprintf("%d channel(s) remain auto-disabled after the %s grace period and have been isolated automatically:\n", len(items), formatMinutesLabel(graceMinutes, false)))
	}
	for _, item := range items {
		summary := SummarizeChannelError(item.Reason, zh)
		textBuilder.WriteString(fmt.Sprintf("- %s (#%d) [%s | %s]: %s\n", item.ChannelName, item.ChannelID, summary.Category, formatDurationHuman(item.DisabledFor, zh), summary.ShortCause))
	}
	plainText = strings.TrimSpace(textBuilder.String())

	var spec AdminMonitorEmailSpec
	if zh {
		badge := "定时汇总"
		if uncoveredChannels > 0 {
			badge = "需关注 · 无备用渠道"
		}
		spec = AdminMonitorEmailSpec{
			Lang:      lang,
			Tone:      tone,
			Badge:     badge,
			Title:     fmt.Sprintf("%d 个渠道持续异常，已自动隔离下架", len(items)),
			Lead:      fmt.Sprintf("以下渠道已超过 %s 仍未自行恢复；短时波动并已自动恢复的渠道已静默过滤，不作打扰。", formatMinutesLabel(graceMinutes, true)),
			CheckedAt: now,
			KPIs: []AdminEmailKPI{
				{Label: "持续异常渠道", Value: fmt.Sprintf("%d", len(items)), Tone: tone},
				{Label: "无备用兜底", Value: fmt.Sprintf("%d", uncoveredChannels), Tone: func() AdminEmailTone {
					if uncoveredChannels > 0 {
						return AdminEmailToneCritical
					}
					return AdminEmailToneSuccess
				}()},
				{Label: "最长异常时长", Value: formatDurationHuman(maxDuration, true), Tone: AdminEmailToneInfo},
				{Label: "网关处置", Value: "已自动禁用", Tone: AdminEmailToneInfo},
			},
			BodyHTML:   renderChannelItemsTableHTML(items, true),
			ActionText: "前往渠道管理查看",
			ActionPath: "/channels",
			FooterNote: func() string {
				if cooldownMinutes <= 0 {
					return fmt.Sprintf("提醒策略：无备用渠道故障恢复前仅提醒一次；短时波动（%s 内自动恢复）不发邮件。", formatMinutesLabel(graceMinutes, true))
				}
				return fmt.Sprintf("提醒策略：无备用渠道同一对象每 %s 最多提醒一次；短时波动（%s 内自动恢复）不发邮件。", formatMinutesLabel(cooldownMinutes, true), formatMinutesLabel(graceMinutes, true))
			}(),
		}
	} else {
		badge := "Health Digest"
		if uncoveredChannels > 0 {
			badge = "No Backup Channel"
		}
		spec = AdminMonitorEmailSpec{
			Lang:      lang,
			Tone:      tone,
			Badge:     badge,
			Title:     fmt.Sprintf("%d channel(s) remain auto-disabled", len(items)),
			Lead:      fmt.Sprintf("These channels stayed unhealthy past the %s grace window. Transient recoveries were filtered out automatically.", formatMinutesLabel(graceMinutes, false)),
			CheckedAt: now,
			KPIs: []AdminEmailKPI{
				{Label: "Disabled Channels", Value: fmt.Sprintf("%d", len(items)), Tone: tone},
				{Label: "No Backup", Value: fmt.Sprintf("%d", uncoveredChannels), Tone: func() AdminEmailTone {
					if uncoveredChannels > 0 {
						return AdminEmailToneCritical
					}
					return AdminEmailToneSuccess
				}()},
				{Label: "Longest Outage", Value: formatDurationHuman(maxDuration, false), Tone: AdminEmailToneInfo},
				{Label: "Gateway Action", Value: "Isolated", Tone: AdminEmailToneInfo},
			},
			BodyHTML:   renderChannelItemsTableHTML(items, false),
			ActionText: "Open Channel Management",
			ActionPath: "/channels",
			FooterNote: func() string {
				if cooldownMinutes <= 0 {
					return fmt.Sprintf("Alert policy: no-backup channel outages notify once until recovery; transient outages recovering within %s are suppressed.", formatMinutesLabel(graceMinutes, false))
				}
				return fmt.Sprintf("Alert policy: at most once every %s per no-backup channel; transient outages recovering within %s are suppressed.", formatMinutesLabel(cooldownMinutes, false), formatMinutesLabel(graceMinutes, false))
			}(),
		}
	}

	htmlBody = RenderAdminMonitorEmail(spec)
	return subject, plainText, htmlBody
}

func RenderBackedUpChannelDailySummaryEmail(lang string, events []ChannelDailySummaryEvent, disabledItems []ChannelAlertDigestItem, now time.Time) (subject, plainText, htmlBody string) {
	zh := isChineseLang(lang)
	systemName, _, _ := adminEmailSystemMeta()

	type channelRollup struct {
		ChannelID      int
		ChannelName    string
		Groups         []string
		DisabledCount  int
		EnabledCount   int
		StillDisabled  bool
		DisabledFor    time.Duration
		LatestReason   string
		LatestOccurred int64
	}

	rollups := make(map[int]*channelRollup)
	getRollup := func(id int, name string, groups []string) *channelRollup {
		r, ok := rollups[id]
		if !ok {
			r = &channelRollup{ChannelID: id, ChannelName: name, Groups: groups}
			rollups[id] = r
		} else {
			if r.ChannelName == "" && name != "" {
				r.ChannelName = name
			}
			if len(r.Groups) == 0 && len(groups) > 0 {
				r.Groups = groups
			}
		}
		return r
	}

	totalDisabledEvents := 0
	totalEnabledEvents := 0
	for _, ev := range events {
		r := getRollup(ev.ChannelID, ev.ChannelName, ev.Groups)
		switch ev.Action {
		case "auto_disabled":
			r.DisabledCount++
			totalDisabledEvents++
		case "auto_enabled":
			r.EnabledCount++
			totalEnabledEvents++
		}
		if ev.OccurredAt >= r.LatestOccurred {
			r.LatestOccurred = ev.OccurredAt
			if strings.TrimSpace(ev.Reason) != "" {
				r.LatestReason = ev.Reason
			}
		}
	}
	for _, item := range disabledItems {
		r := getRollup(item.ChannelID, item.ChannelName, item.Groups)
		r.StillDisabled = true
		r.DisabledFor = item.DisabledFor
		if strings.TrimSpace(item.Reason) != "" {
			r.LatestReason = item.Reason
		}
	}

	ordered := make([]*channelRollup, 0, len(rollups))
	for _, r := range rollups {
		ordered = append(ordered, r)
	}
	sort.Slice(ordered, func(i, j int) bool {
		if ordered[i].StillDisabled != ordered[j].StillDisabled {
			return ordered[i].StillDisabled
		}
		if ordered[i].DisabledCount != ordered[j].DisabledCount {
			return ordered[i].DisabledCount > ordered[j].DisabledCount
		}
		return ordered[i].ChannelID < ordered[j].ChannelID
	})

	if zh {
		subject = fmt.Sprintf("[%s] 渠道每日状态总结（有备用兜底：%d 个渠道有变动）", systemName, len(ordered))
	} else {
		subject = fmt.Sprintf("[%s] Daily Backed-Up Channel Summary (%d channel(s))", systemName, len(ordered))
	}

	var textBuilder strings.Builder
	if zh {
		textBuilder.WriteString(fmt.Sprintf("以下为近 24 小时有备用渠道兜底的单渠道自动禁用/恢复汇总（共涉及 %d 个渠道，禁用 %d 次，恢复 %d 次，当前仍禁用 %d 个）：\n", len(ordered), totalDisabledEvents, totalEnabledEvents, len(disabledItems)))
	} else {
		textBuilder.WriteString(fmt.Sprintf("Daily summary of backed-up channel auto-disable/recovery events (%d channel(s), %d disable(s), %d recovery(s), %d still disabled):\n", len(ordered), totalDisabledEvents, totalEnabledEvents, len(disabledItems)))
	}

	var cardsBuilder strings.Builder
	for _, r := range ordered {
		groupLabel := strings.Join(r.Groups, ", ")
		if groupLabel == "" {
			groupLabel = "-"
		}
		causeText := "-"
		if strings.TrimSpace(r.LatestReason) != "" {
			causeText = SummarizeChannelError(r.LatestReason, zh).ShortCause
		}
		if zh {
			statusText := "已恢复"
			statusBg, statusFg := "#ECFDF5", "#047857"
			if r.StillDisabled {
				statusText = fmt.Sprintf("仍禁用（%s）", formatDurationHuman(r.DisabledFor, true))
				statusBg, statusFg = "#FFFBEB", "#B45309"
			}
			textBuilder.WriteString(fmt.Sprintf("- %s (#%d) [%s] 禁用 %d 次 / 恢复 %d 次 | 分组: %s | 原因: %s\n", r.ChannelName, r.ChannelID, statusText, r.DisabledCount, r.EnabledCount, groupLabel, causeText))
			cardsBuilder.WriteString(fmt.Sprintf(
				`<div style="border:1px solid #E5E7EB;border-radius:10px;padding:12px 14px;margin-bottom:10px;background-color:#FFFFFF;">`+
					`<div style="font-size:14px;font-weight:700;color:#111827;">%s <span style="color:#6B7280;font-weight:500;">#%d</span> `+
					`<span style="display:inline-block;margin-left:6px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;background:%s;color:%s;">%s</span></div>`+
					`<div style="margin-top:6px;font-size:12px;color:#4B5563;">分组：%s · 自动禁用 %d 次 · 自动恢复 %d 次</div>`+
					`<div style="margin-top:4px;font-size:12px;color:#6B7280;">最近原因：%s</div>`+
					`</div>`,
				html.EscapeString(r.ChannelName), r.ChannelID, statusBg, statusFg, html.EscapeString(statusText),
				html.EscapeString(groupLabel), r.DisabledCount, r.EnabledCount, html.EscapeString(causeText),
			))
		} else {
			statusText := "Recovered"
			statusBg, statusFg := "#ECFDF5", "#047857"
			if r.StillDisabled {
				statusText = fmt.Sprintf("Still disabled (%s)", formatDurationHuman(r.DisabledFor, false))
				statusBg, statusFg = "#FFFBEB", "#B45309"
			}
			textBuilder.WriteString(fmt.Sprintf("- %s (#%d) [%s] disabled %d / enabled %d | groups: %s | reason: %s\n", r.ChannelName, r.ChannelID, statusText, r.DisabledCount, r.EnabledCount, groupLabel, causeText))
			cardsBuilder.WriteString(fmt.Sprintf(
				`<div style="border:1px solid #E5E7EB;border-radius:10px;padding:12px 14px;margin-bottom:10px;background-color:#FFFFFF;">`+
					`<div style="font-size:14px;font-weight:700;color:#111827;">%s <span style="color:#6B7280;font-weight:500;">#%d</span> `+
					`<span style="display:inline-block;margin-left:6px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;background:%s;color:%s;">%s</span></div>`+
					`<div style="margin-top:6px;font-size:12px;color:#4B5563;">Groups: %s · Disabled %d · Recovered %d</div>`+
					`<div style="margin-top:4px;font-size:12px;color:#6B7280;">Latest reason: %s</div>`+
					`</div>`,
				html.EscapeString(r.ChannelName), r.ChannelID, statusBg, statusFg, html.EscapeString(statusText),
				html.EscapeString(groupLabel), r.DisabledCount, r.EnabledCount, html.EscapeString(causeText),
			))
		}
	}

	plainText = strings.TrimSpace(textBuilder.String())
	tone := AdminEmailToneInfo
	if len(disabledItems) > 0 {
		tone = AdminEmailToneWarning
	}

	var spec AdminMonitorEmailSpec
	if zh {
		spec = AdminMonitorEmailSpec{
			Lang:      lang,
			Tone:      tone,
			Badge:     "每日 14:00 汇总",
			Title:     fmt.Sprintf("有备用渠道状态总结（%d 个渠道）", len(ordered)),
			Lead:      "以下渠道在自动禁用或恢复期间均有其他可用备用渠道兜底，未影响线上请求，统一于每日下午 14:00 总结发送一次。",
			CheckedAt: now,
			KPIs: []AdminEmailKPI{
				{Label: "涉及渠道", Value: fmt.Sprintf("%d", len(ordered)), Tone: AdminEmailToneInfo},
				{Label: "仍处于禁用", Value: fmt.Sprintf("%d", len(disabledItems)), Tone: tone},
				{Label: "24h 自动禁用", Value: fmt.Sprintf("%d 次", totalDisabledEvents), Tone: AdminEmailToneWarning},
				{Label: "24h 自动恢复", Value: fmt.Sprintf("%d 次", totalEnabledEvents), Tone: AdminEmailToneSuccess},
			},
			BodyHTML:   cardsBuilder.String(),
			ActionText: "前往渠道管理查看",
			ActionPath: "/channels",
			FooterNote: "汇总频率：有备用渠道的单渠道自动禁用/启用每日 14:00 汇总一次；无备用渠道的故障按每对象冷却时间单独提醒。",
		}
	} else {
		spec = AdminMonitorEmailSpec{
			Lang:      lang,
			Tone:      tone,
			Badge:     "Daily 14:00 Summary",
			Title:     fmt.Sprintf("Backed-up channel summary (%d channel(s))", len(ordered)),
			Lead:      "All channels below had active backup coverage during disable/recovery events and are summarized once daily at 14:00.",
			CheckedAt: now,
			KPIs: []AdminEmailKPI{
				{Label: "Channels", Value: fmt.Sprintf("%d", len(ordered)), Tone: AdminEmailToneInfo},
				{Label: "Still Disabled", Value: fmt.Sprintf("%d", len(disabledItems)), Tone: tone},
				{Label: "Auto-Disables", Value: fmt.Sprintf("%d", totalDisabledEvents), Tone: AdminEmailToneWarning},
				{Label: "Auto-Recoveries", Value: fmt.Sprintf("%d", totalEnabledEvents), Tone: AdminEmailToneSuccess},
			},
			BodyHTML:   cardsBuilder.String(),
			ActionText: "Open Channel Management",
			ActionPath: "/channels",
			FooterNote: "Cadence: backed-up channel disable/recovery events are summarized once daily at 14:00 Asia/Shanghai.",
		}
	}

	htmlBody = RenderAdminMonitorEmail(spec)
	return subject, plainText, htmlBody
}

func RenderChannelDisabledEmail(lang string, item ChannelAlertDigestItem, now time.Time) (subject, plainText, htmlBody string) {
	zh := isChineseLang(lang)
	errSummary := SummarizeChannelError(item.Reason, zh)
	params := map[string]any{"Name": item.ChannelName, "Id": item.ChannelID, "Reason": errSummary.ShortCause}
	subject = i18n.Translate(lang, i18n.MsgChannelNotifyDisabledSubject, params)
	plainText = i18n.Translate(lang, i18n.MsgChannelNotifyDisabledContent, params)

	tone := errSummary.BadgeTone
	if len(item.UncoveredModels) > 0 {
		tone = AdminEmailToneCritical
	}

	var spec AdminMonitorEmailSpec
	if zh {
		backupStatus := "有备用兜底"
		backupTone := AdminEmailToneSuccess
		if len(item.UncoveredModels) > 0 {
			backupStatus = "无备用渠道"
			backupTone = AdminEmailToneCritical
		}
		spec = AdminMonitorEmailSpec{
			Lang:      lang,
			Tone:      tone,
			Badge:     errSummary.Category,
			Title:     fmt.Sprintf("渠道「%s」（#%d）已自动禁用", item.ChannelName, item.ChannelID),
			Lead:      "网关已自动隔离该渠道以保护线上请求，后续将按退避策略尝试自动恢复。",
			CheckedAt: now,
			KPIs: []AdminEmailKPI{
				{Label: "故障归类", Value: errSummary.Category, Tone: errSummary.BadgeTone},
				{Label: "兜底状态", Value: backupStatus, Tone: backupTone},
				{Label: "网关处置", Value: "已自动禁用", Tone: AdminEmailToneInfo},
			},
			BodyHTML:   renderChannelItemsTableHTML([]ChannelAlertDigestItem{item}, true),
			ActionText: "前往渠道管理查看",
			ActionPath: "/channels",
		}
	} else {
		backupStatus := "Backup active"
		backupTone := AdminEmailToneSuccess
		if len(item.UncoveredModels) > 0 {
			backupStatus = "No backup"
			backupTone = AdminEmailToneCritical
		}
		spec = AdminMonitorEmailSpec{
			Lang:      lang,
			Tone:      tone,
			Badge:     errSummary.Category,
			Title:     fmt.Sprintf("Channel %q (#%d) auto-disabled", item.ChannelName, item.ChannelID),
			Lead:      "The gateway automatically isolated this channel to protect traffic and will retry recovery with backoff.",
			CheckedAt: now,
			KPIs: []AdminEmailKPI{
				{Label: "Category", Value: errSummary.Category, Tone: errSummary.BadgeTone},
				{Label: "Backup", Value: backupStatus, Tone: backupTone},
				{Label: "Action", Value: "Isolated", Tone: AdminEmailToneInfo},
			},
			BodyHTML:   renderChannelItemsTableHTML([]ChannelAlertDigestItem{item}, false),
			ActionText: "Open Channel Management",
			ActionPath: "/channels",
		}
	}

	htmlBody = RenderAdminMonitorEmail(spec)
	return subject, plainText, htmlBody
}

func RenderChannelEnabledEmail(lang string, channelName string, channelId int, now time.Time) (subject, plainText, htmlBody string) {
	zh := isChineseLang(lang)
	params := map[string]any{"Name": channelName, "Id": channelId}
	subject = i18n.Translate(lang, i18n.MsgChannelNotifyEnabledSubject, params)
	plainText = i18n.Translate(lang, i18n.MsgChannelNotifyEnabledContent, params)

	var spec AdminMonitorEmailSpec
	if zh {
		spec = AdminMonitorEmailSpec{
			Lang:       lang,
			Tone:       AdminEmailToneSuccess,
			Badge:      "已自动恢复",
			Title:      fmt.Sprintf("渠道「%s」（#%d）已恢复启用", channelName, channelId),
			Lead:       "后台探活已验证该渠道恢复正常，系统已重新将其放回可用路由池。",
			CheckedAt:  now,
			ActionText: "查看渠道状态",
			ActionPath: "/channels",
		}
	} else {
		spec = AdminMonitorEmailSpec{
			Lang:       lang,
			Tone:       AdminEmailToneSuccess,
			Badge:      "Recovered",
			Title:      fmt.Sprintf("Channel %q (#%d) re-enabled", channelName, channelId),
			Lead:       "Health checks confirmed this channel is healthy again and restored it to active routing.",
			CheckedAt:  now,
			ActionText: "View Channels",
			ActionPath: "/channels",
		}
	}
	htmlBody = RenderAdminMonitorEmail(spec)
	return subject, plainText, htmlBody
}

func RenderUpstreamModelUpdateEmail(lang string, data UpstreamModelUpdateEmailData, plainText string, now time.Time) string {
	zh := isChineseLang(lang)
	var body strings.Builder
	if len(data.ChannelSummaries) > 0 {
		body.WriteString(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #E5E7EB;font-size:13px;margin-bottom:14px;table-layout:fixed;">`)
		if zh {
			body.WriteString(`<thead><tr style="background-color:#F9FAFB;text-align:left;color:#6B7280;font-size:12px;"><th style="padding:8px 10px;border-bottom:1px solid #E5E7EB;width:56%;">变更渠道</th><th style="padding:8px 8px;border-bottom:1px solid #E5E7EB;width:22%;white-space:nowrap;">新增</th><th style="padding:8px 8px;border-bottom:1px solid #E5E7EB;width:22%;white-space:nowrap;">下线</th></tr></thead>`)
		} else {
			body.WriteString(`<thead><tr style="background-color:#F9FAFB;text-align:left;color:#6B7280;font-size:12px;"><th style="padding:8px 10px;border-bottom:1px solid #E5E7EB;width:56%;">Channel</th><th style="padding:8px 8px;border-bottom:1px solid #E5E7EB;width:22%;white-space:nowrap;">Added</th><th style="padding:8px 8px;border-bottom:1px solid #E5E7EB;width:22%;white-space:nowrap;">Removed</th></tr></thead>`)
		}
		body.WriteString(`<tbody>`)
		limit := min(len(data.ChannelSummaries), 12)
		for idx, item := range data.ChannelSummaries[:limit] {
			rowBg := "#FFFFFF"
			if idx%2 == 1 {
				rowBg = "#FCFCFD"
			}
			body.WriteString(fmt.Sprintf(
				`<tr style="background-color:%s;"><td style="padding:8px 10px;border-bottom:1px solid #F3F4F6;font-weight:600;color:#111827;word-break:break-word;">%s</td><td style="padding:8px 8px;border-bottom:1px solid #F3F4F6;color:#059669;font-weight:600;white-space:nowrap;">+%d</td><td style="padding:8px 8px;border-bottom:1px solid #F3F4F6;color:#DC2626;font-weight:600;white-space:nowrap;">-%d</td></tr>`,
				rowBg, html.EscapeString(item.ChannelName), item.AddCount, item.RemoveCount,
			))
		}
		body.WriteString(`</tbody></table>`)
	}

	if len(data.AddModelSamples) > 0 {
		sample := strings.Join(data.AddModelSamples[:min(len(data.AddModelSamples), 12)], ", ")
		label := "Added models"
		if zh {
			label = "新增模型示例"
		}
		body.WriteString(fmt.Sprintf(`<div style="margin-bottom:10px;padding:10px 12px;background:#ECFDF5;border:1px solid #A7F3D0;border-radius:8px;font-size:12px;color:#065F46;"><strong>%s：</strong>%s</div>`, html.EscapeString(label), html.EscapeString(sample)))
	}
	if len(data.RemoveModelSamples) > 0 {
		sample := strings.Join(data.RemoveModelSamples[:min(len(data.RemoveModelSamples), 12)], ", ")
		label := "Removed models"
		if zh {
			label = "下线模型示例"
		}
		body.WriteString(fmt.Sprintf(`<div style="margin-bottom:10px;padding:10px 12px;background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;font-size:12px;color:#991B1B;"><strong>%s：</strong>%s</div>`, html.EscapeString(label), html.EscapeString(sample)))
	}
	if len(data.FailedChannelIDs) > 0 {
		ids := make([]string, 0, min(len(data.FailedChannelIDs), 10))
		for _, id := range data.FailedChannelIDs[:min(len(data.FailedChannelIDs), 10)] {
			ids = append(ids, fmt.Sprintf("#%d", id))
		}
		label := "Failed channel checks"
		if zh {
			label = "巡检失败渠道"
		}
		body.WriteString(fmt.Sprintf(`<div style="padding:10px 12px;background:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;font-size:12px;color:#92400E;"><strong>%s：</strong>%s</div>`, html.EscapeString(label), html.EscapeString(strings.Join(ids, ", "))))
	}
	if body.Len() == 0 && plainText != "" {
		body.WriteString(fmt.Sprintf(`<p style="margin:0;font-size:13px;color:#374151;line-height:1.6;">%s</p>`, strings.ReplaceAll(html.EscapeString(plainText), "\n", "<br/>")))
	}

	tone := AdminEmailToneInfo
	if len(data.FailedChannelIDs) > 0 {
		tone = AdminEmailToneWarning
	}
	var spec AdminMonitorEmailSpec
	if zh {
		spec = AdminMonitorEmailSpec{
			Lang:      lang,
			Tone:      tone,
			Badge:     "模型巡检",
			Title:     fmt.Sprintf("上游模型巡检完成（%d 个渠道有变更）", data.ChangedChannels),
			Lead:      fmt.Sprintf("本次共巡检 %d 个渠道，检测到 %d 个新增模型、%d 个下线模型（自动同步 %d 个）。", data.CheckedChannels, data.DetectedAddModels, data.DetectedRemoveCount, data.AutoAddedModels),
			CheckedAt: now,
			KPIs: []AdminEmailKPI{
				{Label: "巡检渠道", Value: fmt.Sprintf("%d", data.CheckedChannels), Tone: AdminEmailToneInfo},
				{Label: "变更渠道", Value: fmt.Sprintf("%d", data.ChangedChannels), Tone: AdminEmailToneInfo},
				{Label: "新增 / 下线", Value: fmt.Sprintf("+%d / -%d", data.DetectedAddModels, data.DetectedRemoveCount), Tone: AdminEmailToneSuccess},
				{Label: "巡检失败", Value: fmt.Sprintf("%d", len(data.FailedChannelIDs)), Tone: func() AdminEmailTone {
					if len(data.FailedChannelIDs) > 0 {
						return AdminEmailToneWarning
					}
					return AdminEmailToneInfo
				}()},
			},
			BodyHTML:   body.String(),
			ActionText: "前往渠道管理处理",
			ActionPath: "/channels",
		}
	} else {
		spec = AdminMonitorEmailSpec{
			Lang:      lang,
			Tone:      tone,
			Badge:     "Model Check",
			Title:     fmt.Sprintf("Upstream model check completed (%d changed)", data.ChangedChannels),
			Lead:      fmt.Sprintf("Checked %d channel(s): +%d added, -%d removed (%d auto-synced).", data.CheckedChannels, data.DetectedAddModels, data.DetectedRemoveCount, data.AutoAddedModels),
			CheckedAt: now,
			KPIs: []AdminEmailKPI{
				{Label: "Checked", Value: fmt.Sprintf("%d", data.CheckedChannels), Tone: AdminEmailToneInfo},
				{Label: "Changed", Value: fmt.Sprintf("%d", data.ChangedChannels), Tone: AdminEmailToneInfo},
				{Label: "Added / Removed", Value: fmt.Sprintf("+%d / -%d", data.DetectedAddModels, data.DetectedRemoveCount), Tone: AdminEmailToneSuccess},
				{Label: "Failed", Value: fmt.Sprintf("%d", len(data.FailedChannelIDs)), Tone: AdminEmailToneWarning},
			},
			BodyHTML:   body.String(),
			ActionText: "Open Channel Management",
			ActionPath: "/channels",
		}
	}
	return RenderAdminMonitorEmail(spec)
}
