package service

import (
	"html"
	"net/url"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
)

type AccountEmailSpec struct {
	Lang        string
	BaseAddress string
	Subtitle    string
	Title       string
	Lead        string
	Preheader   string
	BodyHTML    string
	FooterLines []string
}

func accountEmailHTMLTagLang(lang string) string {
	effective := strings.ToLower(strings.TrimSpace(lang))
	if effective == "" {
		effective = strings.ToLower(strings.TrimSpace(common.DefaultLanguage))
	}
	if strings.HasPrefix(effective, "zh") {
		return "zh-CN"
	}
	return "en"
}

func accountEmailSystemMeta(baseAddress string) (systemName string, logoURL string) {
	systemName, _, defaultLogoURL := adminEmailSystemMeta()
	trimmedBase := strings.TrimRight(strings.TrimSpace(baseAddress), "/")
	if isPublicEmailBaseURL(trimmedBase) {
		return systemName, trimmedBase + "/magirouter-logo.png"
	}
	return systemName, defaultLogoURL
}

func isPublicEmailBaseURL(raw string) bool {
	if raw == "" {
		return false
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Host == "" {
		return false
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "https" && scheme != "http" {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	if host == "" || host == "localhost" || host == "127.0.0.1" || host == "::1" || host == "0.0.0.0" {
		return false
	}
	return true
}

func safeAccountEmailHref(raw string) string {
	trimmed := strings.TrimSpace(raw)
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return "#"
	}
	scheme := strings.ToLower(parsed.Scheme)
	if (scheme != "https" && scheme != "http") || parsed.Host == "" {
		return "#"
	}
	return trimmed
}

func RenderAccountEmail(spec AccountEmailSpec) string {
	htmlLang := accountEmailHTMLTagLang(spec.Lang)
	systemName, logoURL := accountEmailSystemMeta(spec.BaseAddress)
	escapedSystemName := html.EscapeString(systemName)
	escapedLogoURL := html.EscapeString(logoURL)

	var builder strings.Builder
	builder.WriteString(`<!DOCTYPE html><html lang="`)
	builder.WriteString(htmlLang)
	builder.WriteString(`"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><meta name="format-detection" content="telephone=no,date=no,address=no,email=no">`)
	builder.WriteString(`<style type="text/css">`)
	builder.WriteString(`body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}`)
	builder.WriteString(`img{border:0;outline:none;text-decoration:none;}`)
	builder.WriteString(`.mr-account-logo{width:38px!important;height:38px!important;max-width:38px!important;min-width:38px!important;}`)
	builder.WriteString(`a[x-apple-data-detectors],#MessageViewBody a,u+#body a{color:inherit!important;text-decoration:none!important;font-size:inherit!important;font-family:inherit!important;font-weight:inherit!important;line-height:inherit!important;}`)
	builder.WriteString(`@media only screen and (max-width:480px){`)
	builder.WriteString(`.mr-account-outer{padding:16px 10px!important;}`)
	builder.WriteString(`.mr-account-card-pad{padding:24px 20px 22px!important;}`)
	builder.WriteString(`.mr-account-title{font-size:19px!important;}`)
	builder.WriteString(`.mr-account-code{font-size:28px!important;letter-spacing:0.22em!important;padding-left:0.22em!important;}`)
	builder.WriteString(`}</style></head>`)
	builder.WriteString(`<body id="body" style="margin:0;padding:0;background-color:#FFFFFF;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif;color:#111111;">`)

	if trimmedPreheader := strings.TrimSpace(spec.Preheader); trimmedPreheader != "" {
		builder.WriteString(`<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">`)
		builder.WriteString(html.EscapeString(trimmedPreheader))
		builder.WriteString(`</div>`)
	}

	builder.WriteString(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" class="mr-account-outer" style="background-color:#FFFFFF;padding:32px 16px;">`)
	builder.WriteString(`<tr><td align="center">`)
	builder.WriteString(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:440px;width:100%;margin:0 auto;background-color:#FFFFFF;border:1px solid #EAEDF1;border-radius:16px;border-collapse:separate;box-shadow:0 2px 10px rgba(17,24,39,0.03);">`)
	builder.WriteString(`<tr><td class="mr-account-card-pad" style="padding:32px 32px 30px;">`)

	builder.WriteString(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;"><tr>`)
	builder.WriteString(`<td width="40" valign="middle" style="width:40px;padding-right:12px;">`)
	builder.WriteString(`<img class="mr-account-logo" src="`)
	builder.WriteString(escapedLogoURL)
	builder.WriteString(`" alt="`)
	builder.WriteString(escapedSystemName)
	builder.WriteString(`" width="38" height="38" style="display:block;width:38px;height:38px;max-width:38px;min-width:38px;border:0;outline:none;text-decoration:none;font-size:15px;font-weight:700;color:#FA4028;" />`)
	builder.WriteString(`</td><td valign="middle">`)
	builder.WriteString(`<div style="font-size:16px;font-weight:700;color:#111111;line-height:1.25;letter-spacing:-0.01em;">`)
	builder.WriteString(escapedSystemName)
	builder.WriteString(`</div>`)
	if trimmedSubtitle := strings.TrimSpace(spec.Subtitle); trimmedSubtitle != "" {
		builder.WriteString(`<div style="margin-top:2px;font-size:12px;font-weight:400;color:#8C93A0;line-height:1.35;">`)
		builder.WriteString(html.EscapeString(trimmedSubtitle))
		builder.WriteString(`</div>`)
	}
	builder.WriteString(`</td></tr></table>`)

	builder.WriteString(`<h1 class="mr-account-title" style="margin:26px 0 8px;font-size:21px;font-weight:700;color:#111111;line-height:1.35;letter-spacing:-0.015em;">`)
	builder.WriteString(html.EscapeString(spec.Title))
	builder.WriteString(`</h1>`)

	if trimmedLead := strings.TrimSpace(spec.Lead); trimmedLead != "" {
		builder.WriteString(`<p style="margin:0 0 22px;font-size:14px;font-weight:400;color:#5A6270;line-height:1.65;">`)
		builder.WriteString(html.EscapeString(trimmedLead))
		builder.WriteString(`</p>`)
	}

	builder.WriteString(spec.BodyHTML)

	visibleFooters := make([]string, 0, len(spec.FooterLines))
	for _, line := range spec.FooterLines {
		trimmedLine := strings.TrimSpace(line)
		if trimmedLine != "" {
			visibleFooters = append(visibleFooters, trimmedLine)
		}
	}
	if len(visibleFooters) > 0 {
		builder.WriteString(`<div style="margin-top:22px;">`)
		for idx, line := range visibleFooters {
			builder.WriteString(`<div style="`)
			if idx > 0 {
				builder.WriteString(`margin-top:4px;`)
			}
			builder.WriteString(`font-size:13px;line-height:1.65;color:#7A8291;">`)
			builder.WriteString(html.EscapeString(line))
			builder.WriteString(`</div>`)
		}
		builder.WriteString(`</div>`)
	}

	builder.WriteString(`</td></tr></table></td></tr></table></body></html>`)
	return builder.String()
}

func renderAccountEmailCodeBox(code string) string {
	return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;"><tr>` +
		`<td align="center" style="background-color:#FFF4F2;border:1px solid #FDE2DC;border-radius:12px;padding:18px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;font-size:32px;font-weight:700;line-height:1.2;color:#FA4028;">` +
		`<span class="mr-account-code" style="display:inline-block;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;font-size:32px;font-weight:700;line-height:1.2;letter-spacing:0.28em;padding-left:0.28em;color:#FA4028;"><strong>` +
		html.EscapeString(strings.TrimSpace(code)) +
		`</strong></span></td></tr></table>`
}

func renderAccountEmailActionBlock(actionText string, actionURL string, fallbackLabel string) string {
	safeHref := safeAccountEmailHref(actionURL)
	escapedHref := html.EscapeString(safeHref)

	var builder strings.Builder
	builder.WriteString(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;"><tr>`)
	builder.WriteString(`<td align="center" style="background-color:#FA4028;border-radius:10px;">`)
	builder.WriteString(`<a href="`)
	builder.WriteString(escapedHref)
	builder.WriteString(`" style="display:block;padding:13px 20px;font-size:15px;font-weight:600;color:#FFFFFF;text-decoration:none;letter-spacing:0.01em;">`)
	builder.WriteString(html.EscapeString(actionText))
	builder.WriteString(`</a></td></tr></table>`)

	if safeHref != "#" {
		builder.WriteString(`<div style="margin-top:16px;padding:12px 14px;background-color:#F8F9FB;border:1px solid #EEF0F4;border-radius:10px;">`)
		if trimmedLabel := strings.TrimSpace(fallbackLabel); trimmedLabel != "" {
			builder.WriteString(`<div style="font-size:12px;color:#7A8291;line-height:1.5;margin-bottom:4px;">`)
			builder.WriteString(html.EscapeString(trimmedLabel))
			builder.WriteString(`</div>`)
		}
		builder.WriteString(`<div style="font-size:12px;color:#5A6270;line-height:1.5;word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;">`)
		builder.WriteString(escapedHref)
		builder.WriteString(`</div></div>`)
	}
	return builder.String()
}

func renderAccountEmailNoticeBox(label string, detail string) string {
	var builder strings.Builder
	builder.WriteString(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;"><tr>`)
	builder.WriteString(`<td style="background-color:#FFF4F2;border:1px solid #FDE2DC;border-radius:12px;padding:16px 18px;">`)
	if trimmedLabel := strings.TrimSpace(label); trimmedLabel != "" {
		builder.WriteString(`<div style="font-size:12px;font-weight:600;color:#FA4028;line-height:1.4;margin-bottom:6px;">`)
		builder.WriteString(html.EscapeString(trimmedLabel))
		builder.WriteString(`</div>`)
	}
	builder.WriteString(`<div style="font-size:14px;font-weight:600;color:#111111;line-height:1.55;">`)
	builder.WriteString(html.EscapeString(detail))
	builder.WriteString(`</div></td></tr></table>`)
	return builder.String()
}

func RenderVerificationCodeEmail(lang string, code string, validMinutes int, baseAddress string) (subject string, htmlBody string) {
	systemName, _ := accountEmailSystemMeta(baseAddress)
	systemParams := map[string]any{"SystemName": systemName}
	validityText := i18n.Translate(lang, i18n.MsgEmailVerificationValidity, map[string]any{"Minutes": validMinutes})
	subject = i18n.Translate(lang, i18n.MsgEmailVerificationSubject, systemParams)
	htmlBody = RenderAccountEmail(AccountEmailSpec{
		Lang:        lang,
		BaseAddress: baseAddress,
		Subtitle:    i18n.Translate(lang, i18n.MsgEmailAccountSubtitleVerify),
		Title:       i18n.Translate(lang, i18n.MsgEmailVerificationTitle),
		Lead:        i18n.Translate(lang, i18n.MsgEmailVerificationGreeting, systemParams),
		Preheader:   validityText,
		BodyHTML:    renderAccountEmailCodeBox(code),
		FooterLines: []string{
			validityText,
			i18n.Translate(lang, i18n.MsgEmailVerificationIgnore),
		},
	})
	return subject, htmlBody
}

func RenderEmailBindingCodeEmail(lang string, code string, validMinutes int, isOldEmail bool) (subject string, htmlBody string) {
	systemName, _ := accountEmailSystemMeta("")
	subject = i18n.Translate(lang, i18n.MsgEmailBindingSubject, map[string]any{"SystemName": systemName})
	titleKey := i18n.MsgEmailBindingNewTitle
	introKey := i18n.MsgEmailBindingNewIntro
	adviceKey := i18n.MsgEmailBindingNewValidity
	if isOldEmail {
		titleKey = i18n.MsgEmailBindingOldTitle
		introKey = i18n.MsgEmailBindingOldIntro
		adviceKey = i18n.MsgEmailBindingOldValidity
	}
	validityText := i18n.Translate(lang, i18n.MsgEmailBindingValidity, map[string]any{"Minutes": validMinutes})
	htmlBody = RenderAccountEmail(AccountEmailSpec{
		Lang:      lang,
		Subtitle:  i18n.Translate(lang, i18n.MsgEmailAccountSubtitleVerify),
		Title:     i18n.Translate(lang, titleKey),
		Lead:      i18n.Translate(lang, introKey),
		Preheader: validityText,
		BodyHTML:  renderAccountEmailCodeBox(code),
		FooterLines: []string{
			validityText,
			i18n.Translate(lang, adviceKey),
		},
	})
	return subject, htmlBody
}

func RenderPasswordResetEmail(lang string, resetLink string, validMinutes int, baseAddress string) (subject string, htmlBody string) {
	systemName, _ := accountEmailSystemMeta(baseAddress)
	systemParams := map[string]any{"SystemName": systemName}
	validityText := i18n.Translate(lang, i18n.MsgEmailPasswordResetValidity, map[string]any{"Minutes": validMinutes})
	subject = i18n.Translate(lang, i18n.MsgEmailPasswordResetSubject, systemParams)
	htmlBody = RenderAccountEmail(AccountEmailSpec{
		Lang:        lang,
		BaseAddress: baseAddress,
		Subtitle:    i18n.Translate(lang, i18n.MsgEmailAccountSubtitleVerify),
		Title:       i18n.Translate(lang, i18n.MsgEmailPasswordResetTitle),
		Lead:        i18n.Translate(lang, i18n.MsgEmailPasswordResetGreeting, systemParams),
		Preheader:   validityText,
		BodyHTML: renderAccountEmailActionBlock(
			i18n.Translate(lang, i18n.MsgEmailPasswordResetAction),
			resetLink,
			i18n.Translate(lang, i18n.MsgEmailPasswordResetLinkFallback),
		),
		FooterLines: []string{
			validityText,
			i18n.Translate(lang, i18n.MsgEmailVerificationIgnore),
		},
	})
	return subject, htmlBody
}

func RenderAccountSecurityNoticeEmail(lang string, eventText string) (subject string, htmlBody string) {
	systemName, _ := accountEmailSystemMeta("")
	subject = i18n.Translate(lang, i18n.MsgEmailSecurityNoticeSubject, map[string]any{"SystemName": systemName})
	introText := i18n.Translate(lang, i18n.MsgEmailSecurityNoticeIntro)
	changedText := i18n.Translate(lang, i18n.MsgEmailSecurityNoticeChanged, map[string]any{"Event": eventText})
	htmlBody = RenderAccountEmail(AccountEmailSpec{
		Lang:      lang,
		Subtitle:  i18n.Translate(lang, i18n.MsgEmailAccountSubtitleNotice),
		Title:     i18n.Translate(lang, i18n.MsgEmailSecurityNoticeTitle),
		Lead:      introText,
		Preheader: introText,
		BodyHTML: renderAccountEmailNoticeBox(
			i18n.Translate(lang, i18n.MsgEmailSecurityNoticeDetailLabel),
			changedText,
		),
		FooterLines: []string{
			i18n.Translate(lang, i18n.MsgEmailSecurityNoticeSelfHint),
			i18n.Translate(lang, i18n.MsgEmailSecurityNoticeAdvice),
		},
	})
	return subject, htmlBody
}
