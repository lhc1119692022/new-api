package service

import (
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func withAccountEmailTestBrand(t *testing.T, systemName string, serverAddress string) {
	t.Helper()
	require.NoError(t, i18n.Init())

	previousSystemName := common.SystemName
	common.SystemName = systemName

	common.OptionMapRWMutex.Lock()
	previousOptionMap := common.OptionMap
	previousServerAddress := ""
	hadServerAddress := false
	if common.OptionMap == nil {
		common.OptionMap = map[string]string{}
	} else {
		previousServerAddress, hadServerAddress = common.OptionMap["ServerAddress"]
	}
	common.OptionMap["ServerAddress"] = serverAddress
	common.OptionMapRWMutex.Unlock()

	t.Cleanup(func() {
		common.SystemName = previousSystemName
		common.OptionMapRWMutex.Lock()
		if previousOptionMap == nil {
			common.OptionMap = nil
		} else if hadServerAddress {
			common.OptionMap["ServerAddress"] = previousServerAddress
		} else {
			delete(common.OptionMap, "ServerAddress")
		}
		common.OptionMapRWMutex.Unlock()
	})
}

func TestRenderVerificationCodeEmailZhAndEn(t *testing.T) {
	withAccountEmailTestBrand(t, "MagiRouter", "https://magirouter.com")

	zhSubject, zhHTML := RenderVerificationCodeEmail("zh-CN", "462914", 10, "https://cn.magirouter.com")
	assert.Equal(t, "MagiRouter 邮箱验证码", zhSubject)
	assert.Contains(t, zhHTML, `<html lang="zh-CN">`)
	assert.Contains(t, zhHTML, `https://cn.magirouter.com/magirouter-logo.png`)
	assert.Contains(t, zhHTML, "账号安全验证")
	assert.Contains(t, zhHTML, "验证你的账号")
	assert.Contains(t, zhHTML, "请输入下面的验证码完成操作：")
	assert.Contains(t, zhHTML, `<strong>462914</strong>`)
	assert.Contains(t, zhHTML, "#FFF4F2")
	assert.Contains(t, zhHTML, "#FA4028")
	assert.Contains(t, zhHTML, "验证码 10 分钟内有效。")
	assert.Contains(t, zhHTML, "如非本人操作，请忽略此邮件。")
	assert.Equal(t, 1, strings.Count(zhHTML, "462914"), "verification code must appear only in the code block, not leaked into preheader")

	enSubject, enHTML := RenderVerificationCodeEmail("en", "462914", 10, "http://localhost:3000")
	assert.Equal(t, "MagiRouter Verification Code", enSubject)
	assert.Contains(t, enHTML, `<html lang="en">`)
	assert.Contains(t, enHTML, `https://magirouter.com/magirouter-logo.png`, "localhost base address should fall back to configured public server address")
	assert.Contains(t, enHTML, "Account Security Verification")
	assert.Contains(t, enHTML, "Verify your account")
	assert.Contains(t, enHTML, `<strong>462914</strong>`)
	assert.Contains(t, enHTML, "This code is valid for 10 minutes.")
}

func TestRenderEmailBindingCodeEmailNewAndOld(t *testing.T) {
	withAccountEmailTestBrand(t, "MagiRouter", "")

	newSubject, newHTML := RenderEmailBindingCodeEmail("zh-CN", "839205", 10, false)
	assert.Equal(t, "MagiRouter 邮箱绑定确认", newSubject)
	assert.Contains(t, newHTML, `https://magirouter.com/magirouter-logo.png`)
	assert.Contains(t, newHTML, "确认绑定邮箱")
	assert.Contains(t, newHTML, "请确认将此邮箱地址绑定到您的账户。")
	assert.Contains(t, newHTML, `<strong>839205</strong>`)
	assert.Contains(t, newHTML, "验证码 10 分钟内有效。")
	assert.Contains(t, newHTML, "如果不是您本人操作，请勿把验证码告诉任何人。")

	oldSubject, oldHTML := RenderEmailBindingCodeEmail("zh-CN", "194027", 10, true)
	assert.Equal(t, "MagiRouter 邮箱绑定确认", oldSubject)
	assert.Contains(t, oldHTML, "确认更换邮箱")
	assert.Contains(t, oldHTML, "您的账户正在申请更换邮箱地址，请确认替换当前邮箱。")
	assert.Contains(t, oldHTML, `<strong>194027</strong>`)
	assert.Contains(t, oldHTML, "如果不是您本人操作，请勿把验证码告诉任何人，并联系管理员。")

	enSubject, enHTML := RenderEmailBindingCodeEmail("en", "839205", 10, false)
	assert.Equal(t, "MagiRouter — Confirm your email address", enSubject)
	assert.Contains(t, enHTML, "Confirm your email address")
	assert.Contains(t, enHTML, "Confirm linking this email address to your account.")
	assert.Contains(t, enHTML, `<strong>839205</strong>`)
}

func TestRenderPasswordResetEmailAndSafeHref(t *testing.T) {
	withAccountEmailTestBrand(t, "MagiRouter", "https://magirouter.com")

	resetURL := "https://magirouter.com/user/reset?email=demo%40example.com&token=abcdef012345"
	subject, bodyHTML := RenderPasswordResetEmail("zh-CN", resetURL, 10, "https://magirouter.com")
	assert.Equal(t, "MagiRouter 密码重置", subject)
	assert.Contains(t, bodyHTML, "重置登录密码")
	assert.Contains(t, bodyHTML, "重置密码")
	assert.Contains(t, bodyHTML, `href="https://magirouter.com/user/reset?email=demo%40example.com&amp;token=abcdef012345"`)
	assert.Contains(t, bodyHTML, "如果按钮无法点击，请复制以下链接到浏览器打开：")
	assert.Contains(t, bodyHTML, "重置链接 10 分钟内有效。")

	_, unsafeHTML := RenderPasswordResetEmail("en", `javascript:alert("xss")`, 10, "")
	assert.Contains(t, unsafeHTML, `href="#"`)
	assert.NotContains(t, unsafeHTML, `javascript:alert`)
}

func TestRenderAccountSecurityNoticeEmailEscapesOnce(t *testing.T) {
	withAccountEmailTestBrand(t, "Magi & Router", "https://magirouter.com")

	subject, bodyHTML := RenderAccountSecurityNoticeEmail("en", "Login account linked: <b>Corp</b>")
	assert.Equal(t, "Magi & Router — Account security notification", subject)
	assert.Contains(t, bodyHTML, "Magi &amp; Router")
	assert.Contains(t, bodyHTML, "Account Security Notice")
	assert.Contains(t, bodyHTML, "Account security alert")
	assert.Contains(t, bodyHTML, "Change details")
	assert.Contains(t, bodyHTML, "Your account security settings have changed: Login account linked: &lt;b&gt;Corp&lt;/b&gt;.")
	assert.NotContains(t, bodyHTML, "&amp;lt;b&amp;gt;")
}
