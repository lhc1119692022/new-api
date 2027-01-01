package i18n

// Message keys of i18n/locales/*.yaml, for text the backend translates itself:
// errors returned to AI clients, emails and notifications. Web console messages
// are not listed here; the web console translates them (see common.Message).

// Errors returned to AI clients
const (
	MsgDatabaseError          = "common.database_error"
	MsgAuthUserBanned         = "auth.user_banned"
	MsgTokenGetInfoFailed     = "token.get_info_failed"
	MsgTokenInvalid           = "token.invalid"
	MsgTokenNotProvided       = "token.not_provided"
	MsgTokenStatusUnavailable = "token.status_unavailable"

	MsgAuthClientIPUnresolved           = "auth.client_ip_unresolved"
	MsgAuthTokenIPNotAllowed            = "auth.token_ip_not_allowed"
	MsgAuthTokenGroupForbidden          = "auth.token_group_forbidden"
	MsgAuthTokenGroupDeprecated         = "auth.token_group_deprecated"
	MsgAuthTokenGroupDeletedProtected   = "auth.token_group_deleted_protected"
	MsgAuthTokenGroupEmptyProtected     = "auth.token_group_empty_protected"
	MsgAuthTokenBillingGroupRequired    = "auth.token_billing_group_required"
	MsgAuthTokenGroupUserManagementOnly = "auth.token_group_user_management_only"
	MsgAuthChannelSelectForbidden       = "auth.channel_select_forbidden"

	MsgRateLimitReached      = "rate_limit.reached"
	MsgRateLimitTotalReached = "rate_limit.total_reached"

	MsgConcurrencyLimitReached = "concurrency_limit.reached"
	MsgConcurrencyQueueFull    = "concurrency_limit.queue_full"
	MsgConcurrencyWaitTimeout  = "concurrency_limit.wait_timeout"

	MsgDistributorInvalidRequest               = "distributor.invalid_request"
	MsgDistributorInvalidChannelId             = "distributor.invalid_channel_id"
	MsgDistributorUnexpectedChannel            = "distributor.unexpected_channel"
	MsgDistributorChannelDisabled              = "distributor.channel_disabled"
	MsgDistributorTokenNoModelAccess           = "distributor.token_no_model_access"
	MsgDistributorTokenModelForbidden          = "distributor.token_model_forbidden"
	MsgDistributorModelNameRequired            = "distributor.model_name_required"
	MsgDistributorInvalidPlayground            = "distributor.invalid_playground_request"
	MsgDistributorGroupAccessDenied            = "distributor.group_access_denied"
	MsgDistributorGetChannelFailed             = "distributor.get_channel_failed"
	MsgDistributorModelNotFound                = "distributor.model_not_found"
	MsgDistributorNoAvailableChannel           = "distributor.no_available_channel"
	MsgDistributorNoAvailableChannelTaskPlugin = "distributor.no_available_channel_task_plugin"
	MsgDistributorInvalidParseModel            = "distributor.invalid_request_parse_model"
	MsgDistributorSmartRouteReasoningOnly      = "distributor.smart_route_reasoning_only"

	MsgQuotaUserInsufficient             = "quota.user_insufficient"
	MsgQuotaPreConsumeInsufficient       = "quota.pre_consume_insufficient"
	MsgQuotaSubscriptionInsufficient     = "quota.subscription_insufficient"
	MsgRelayModelPriceNotConfigured      = "relay.model_price_not_configured"
	MsgRelayModelPriceNotConfiguredAdmin = "relay.model_price_not_configured_admin"
	MsgRelayTaskUsagePriceUnsupported    = "relay.task_usage_price_unsupported"
	MsgRelaySharedTaskPriceNeedsOverride = "relay.shared_task_price_needs_override"
	MsgRelayTaskPriceNotConfigured       = "relay.task_price_not_configured"
	MsgRelayTaskChannelDisabled          = "relay.task_channel_disabled"
	MsgRelayGroupSaturated               = "relay.group_saturated"
	MsgRelayGroupUpstreamSaturated       = "relay.group_upstream_saturated"
	MsgRelayRetryGetChannelFailed        = "relay.retry_get_channel_failed"
	MsgRelayRetryNoAvailableChannel      = "relay.retry_no_available_channel"
	MsgRelayAccessTokenUnsupported       = "relay.access_token_unsupported"
	MsgRelayRequestRejected              = "relay.request_rejected"
	MsgRelayRequestPluginFailed          = "relay.request_plugin_failed"
	MsgRelayResponseRejected             = "relay.response_rejected"
	MsgRelayMidjourneyUnconfirmed        = "relay.midjourney_unconfirmed"
)

// Emails and the name of the token created at registration, in the
// recipient's language
const (
	MsgUserDefaultTokenName = "user.default_token_name"

	MsgEmailAccountSubtitleVerify = "email.account.subtitle_verify"
	MsgEmailAccountSubtitleNotice = "email.account.subtitle_notice"

	MsgEmailVerificationSubject  = "email.verification.subject"
	MsgEmailVerificationTitle    = "email.verification.title"
	MsgEmailVerificationGreeting = "email.verification.greeting"
	MsgEmailVerificationCode     = "email.verification.code"
	MsgEmailVerificationValidity = "email.verification.validity"
	MsgEmailVerificationIgnore   = "email.verification.ignore"

	MsgEmailPasswordResetSubject      = "email.password_reset.subject"
	MsgEmailPasswordResetTitle        = "email.password_reset.title"
	MsgEmailPasswordResetGreeting     = "email.password_reset.greeting"
	MsgEmailPasswordResetAction       = "email.password_reset.action"
	MsgEmailPasswordResetLink         = "email.password_reset.link"
	MsgEmailPasswordResetLinkFallback = "email.password_reset.link_fallback"
	MsgEmailPasswordResetValidity     = "email.password_reset.validity"

	MsgEmailBindingSubject     = "email.binding.subject"
	MsgEmailBindingNewTitle    = "email.binding.new_title"
	MsgEmailBindingOldTitle    = "email.binding.old_title"
	MsgEmailBindingNewIntro    = "email.binding.new_intro"
	MsgEmailBindingOldIntro    = "email.binding.old_intro"
	MsgEmailBindingCode        = "email.binding.code"
	MsgEmailBindingValidity    = "email.binding.validity"
	MsgEmailBindingNewValidity = "email.binding.new_validity"
	MsgEmailBindingOldValidity = "email.binding.old_validity"

	MsgEmailSecurityNoticeSubject     = "email.security_notice.subject"
	MsgEmailSecurityNoticeTitle       = "email.security_notice.title"
	MsgEmailSecurityNoticeIntro       = "email.security_notice.intro"
	MsgEmailSecurityNoticeDetailLabel = "email.security_notice.detail_label"
	MsgEmailSecurityNoticeChanged     = "email.security_notice.changed"
	MsgEmailSecurityNoticeSelfHint    = "email.security_notice.self_hint"
	MsgEmailSecurityNoticeAdvice      = "email.security_notice.advice"

	MsgSecurityEventPasswordUpdated      = "email.security_event.password_updated"
	MsgSecurityEventEmailChangeRequested = "email.security_event.email_change_requested"
	MsgSecurityEventEmailChanged         = "email.security_event.email_changed"
	MsgSecurityEventEmailConfirmed       = "email.security_event.email_confirmed"
	MsgSecurityEventLoginLinked          = "email.security_event.login_linked"
	MsgSecurityEventLoginUnlinked        = "email.security_event.login_unlinked"
	MsgSecurityEventWeChatLinked         = "email.security_event.wechat_linked"
)

// Low-quota notices, in the recipient's saved language
const (
	MsgNotifyQuotaLowTitle             = "notify.quota_low_title"
	MsgNotifySubscriptionQuotaLowTitle = "notify.subscription_quota_low_title"
	MsgNotifyQuotaLowBark              = "notify.quota_low_bark"
	MsgNotifyQuotaLowGotify            = "notify.quota_low_gotify"
	MsgNotifyQuotaLowEmail             = "notify.quota_low_email"
)

// Channel notices sent to administrators who receive them and to model update
// watchers
const (
	MsgChannelNotifyDisabledSubject  = "channel.notify_disabled_subject"
	MsgChannelNotifyDisabledContent  = "channel.notify_disabled_content"
	MsgChannelNotifyEnabledSubject   = "channel.notify_enabled_subject"
	MsgChannelNotifyEnabledContent   = "channel.notify_enabled_content"
	MsgChannelNotifyScheduledSubject = "channel.notify_scheduled_subject"
	MsgChannelTestCompletedSubject   = "channel.test_completed_subject"
	MsgChannelTestCompletedContent   = "channel.test_completed_content"
	MsgChannelResponseTimeExceeded   = "channel.response_time_exceeded"

	MsgChannelUpstreamUpdateNotifySubject   = "channel.upstream_update_notify_subject"
	MsgChannelUpstreamUpdateSummary         = "channel.upstream_update_summary"
	MsgChannelUpstreamUpdateChangedChannels = "channel.upstream_update_changed_channels"
	MsgChannelUpstreamUpdateMoreChannels    = "channel.upstream_update_more_channels"
	MsgChannelUpstreamUpdateAddedModels     = "channel.upstream_update_added_models"
	MsgChannelUpstreamUpdateRemovedModels   = "channel.upstream_update_removed_models"
	MsgChannelUpstreamUpdateFailedChannels  = "channel.upstream_update_failed_channels"
	MsgChannelUpstreamUpdateMoreOmitted     = "channel.upstream_update_more_omitted"
)

// Site notices published automatically when models come online or go offline
const (
	MsgModelNoticeLaunchKind         = "model_notice.launch_kind"
	MsgModelNoticeOfflineKind        = "model_notice.offline_kind"
	MsgModelNoticeLaunchTitleSingle  = "model_notice.launch_title_single"
	MsgModelNoticeLaunchTitleMulti   = "model_notice.launch_title_multi"
	MsgModelNoticeOfflineTitleSingle = "model_notice.offline_title_single"
	MsgModelNoticeOfflineTitleMulti  = "model_notice.offline_title_multi"
	MsgModelNoticeLaunchContent      = "model_notice.launch_content"
	MsgModelNoticeOfflineContent     = "model_notice.offline_content"
	MsgModelNoticeGroupsSuffix       = "model_notice.groups_suffix"
	MsgModelNoticePrevGroupsSuffix   = "model_notice.prev_groups_suffix"
	MsgModelNoticeMoreModels         = "model_notice.more_models"
	MsgModelNoticeAutoExtra          = "model_notice.auto_extra"
)
