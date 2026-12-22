package constant

type ContextKey string

const (
	ContextKeyTokenCountMeta  ContextKey = "token_count_meta"
	ContextKeyPromptTokens    ContextKey = "prompt_tokens"
	ContextKeyEstimatedTokens ContextKey = "estimated_tokens"

	ContextKeyOriginalModel    ContextKey = "original_model"
	ContextKeyRequestStartTime ContextKey = "request_start_time"

	/* token related keys */
	ContextKeyTokenUnlimited         ContextKey = "token_unlimited_quota"
	ContextKeyTokenKey               ContextKey = "token_key"
	ContextKeyTokenId                ContextKey = "token_id"
	ContextKeyTokenGroup             ContextKey = "token_group"
	ContextKeyOriginTasks            ContextKey = "origin_tasks"
	ContextKeyChannelConstraints     ContextKey = "channel_constraints"
	ContextKeyTokenModelLimitEnabled ContextKey = "token_model_limit_enabled"
	ContextKeyTokenModelLimit        ContextKey = "token_model_limit"
	ContextKeyTokenCrossGroupRetry   ContextKey = "token_cross_group_retry"
	ContextKeyTokenAutoGroups        ContextKey = "token_auto_groups"
	ContextKeyTokenRoutePolicy       ContextKey = "token_route_policy"

	/* channel related keys */
	ContextKeyUpstreamSiteKey          ContextKey = "upstream_site_key"
	ContextKeyChannelId                ContextKey = "channel_id"
	ContextKeyChannelName              ContextKey = "channel_name"
	ContextKeyChannelCreateTime        ContextKey = "channel_create_time"
	ContextKeyChannelBaseUrl           ContextKey = "base_url"
	ContextKeyChannelType              ContextKey = "channel_type"
	ContextKeyChannelSetting           ContextKey = "channel_setting"
	ContextKeyChannelOtherSetting      ContextKey = "channel_other_setting"
	ContextKeyChannelParamOverride     ContextKey = "param_override"
	ContextKeyChannelHeaderOverride    ContextKey = "header_override"
	ContextKeyChannelOrganization      ContextKey = "channel_organization"
	ContextKeyChannelAutoBan           ContextKey = "auto_ban"
	ContextKeyChannelModelMapping      ContextKey = "model_mapping"
	ContextKeyChannelStatusCodeMapping ContextKey = "status_code_mapping"
	ContextKeyChannelIsMultiKey        ContextKey = "channel_is_multi_key"
	ContextKeyChannelMultiKeyIndex     ContextKey = "channel_multi_key_index"
	ContextKeyChannelKey               ContextKey = "channel_key"
	// ContextKeyProviderPlugin holds the jsplugin.PinnedPlugin whose relay
	// routes serve this request on a task plugin channel.
	ContextKeyProviderPlugin ContextKey = "provider_plugin"

	// ContextKeyUpstreamRequestOrigin is the scheme and host of the last upstream
	// request, which differs from the base URL for absolute Advanced Custom routes
	// and for adaptors that build official endpoints themselves.
	ContextKeyUpstreamRequestOrigin ContextKey = "upstream_request_origin"

	ContextKeyAutoGroup           ContextKey = "auto_group"
	ContextKeyAutoGroupIndex      ContextKey = "auto_group_index"
	ContextKeyAutoGroupRetryIndex ContextKey = "auto_group_retry_index"
	ContextKeyRoutePrimaryGroup   ContextKey = "route_primary_group"
	ContextKeyRouteFallbackFrom   ContextKey = "route_fallback_from"

	/* user related keys */
	ContextKeyUserId             ContextKey = "id"
	ContextKeyUserSetting        ContextKey = "user_setting"
	ContextKeyUserQuota          ContextKey = "user_quota"
	ContextKeyUserStatus         ContextKey = "user_status"
	ContextKeyUserEmail          ContextKey = "user_email"
	ContextKeyUserGroup          ContextKey = "user_group"
	ContextKeyUsingGroup         ContextKey = "group"
	ContextKeyUserName           ContextKey = "username"
	ContextKeyUserMaxConcurrency ContextKey = "user_max_concurrency"
	ContextKeyAwaitFirstSuccess  ContextKey = "await_first_success"

	ContextKeyLocalCountTokens ContextKey = "local_count_tokens"

	ContextKeySystemPromptOverride ContextKey = "system_prompt_override"

	// ContextKeyFileSourcesToCleanup stores file sources that need cleanup when request ends
	ContextKeyFileSourcesToCleanup ContextKey = "file_sources_to_cleanup"

	// ContextKeyAdminRejectReason stores an admin-only reject/block reason extracted from upstream responses.
	// It is not returned to end users, but can be persisted into consume/error logs for debugging.
	ContextKeyAdminRejectReason ContextKey = "admin_reject_reason"

	// ContextKeyLanguage stores the user's language preference for i18n
	ContextKeyLanguage             ContextKey = "language"
	ContextKeyIsStream             ContextKey = "is_stream"
	ContextKeyResponseStreamStatus ContextKey = "response_stream_status"
	ContextKeyClientDisconnected   ContextKey = "client_disconnected"
	ContextKeyClientDisconnectErr  ContextKey = "client_disconnect_error"
	ContextKeyRecoveredTaskId      ContextKey = "recovered_task_id"
	// ContextKeyUpstreamDetached marks an attempt whose upstream request keeps
	// running after the client has disconnected.
	ContextKeyUpstreamDetached ContextKey = "upstream_detached"
	// ContextKeyRejectedRequest holds the summary of the request body the
	// upstream answered with a parameter error, for the administrators' log.
	ContextKeyRejectedRequest  ContextKey = "rejected_request"
	ContextKeyAsyncImageTaskId ContextKey = "async_image_task_id"
	// ContextKeyImageRequestTask holds the task log row of a synchronous image
	// request.
	ContextKeyImageRequestTask ContextKey = "image_request_task"
	// ContextKeyUpstreamImageTaskId is the upstream's own ID of the image, set
	// when the upstream answered the attempt with a task.
	ContextKeyUpstreamImageTaskId ContextKey = "upstream_image_task_id"
	// ContextKeyUpstreamAsync marks an attempt where the upstream turned a
	// synchronous image request into an asynchronous task of its own.
	ContextKeyUpstreamAsync ContextKey = "upstream_async"
	// ContextKeyErrorLogRecorded prevents writing duplicate DB error logs for
	// the same rejected request.
	ContextKeyErrorLogRecorded ContextKey = "error_log_recorded"
	// ContextKeyConsumeLog holds the *model.RecordConsumeLogParams of the
	// request's last consume log, which request plugin report hooks read.
	ContextKeyConsumeLog ContextKey = "consume_log"

	// ContextKeyAuditLogged marks that the current request has already recorded
	// a manage/operation audit log inside the handler. When set, the admin-audit
	// fallback in authHelper (finishAdminAudit) skips its record to avoid
	// duplicate entries.
	ContextKeyAuditLogged ContextKey = "audit_logged"

	// ContextKeyTokenAuditParams contains only the API token operation's safe metadata.
	ContextKeyTokenAuditParams ContextKey = "token_audit_params"
	// ContextKeyTokenAuditRootInfo carries group transitions outside user-visible parameters.
	ContextKeyTokenAuditRootInfo ContextKey = "token_audit_root_info"
	// ContextKeyTokenAuditSucceeded disambiguates token responses that exceed the audit buffer.
	ContextKeyTokenAuditSucceeded ContextKey = "token_audit_succeeded"
)
