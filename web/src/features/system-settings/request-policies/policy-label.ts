import type { TFunction } from 'i18next'

// Labels for the decision events recorded by the backend request policy state
// (reasons, sources and health), the session behaviors, and the auto-disable
// sources reported by the channel operations summary.
export function policyLabel(t: TFunction, value: string): string {
  switch (value) {
    case 'accepted':
      return t('Upstream image task accepted')
    case 'progress':
      return t('Image task progress')
    case 'completed':
      return t('Image task completed')
    case 'failed':
      return t('Image task or result retrieval failed')
    case 'query_recovered':
      return t('Image task query recovered')
    case 'query_unavailable':
      return t('Image task query unavailable; retrying the same task')
    case 'task_id_mismatch':
      return t('Ignored a result for a different image task')
    case 'transport_error':
      return t('Image task query connection failed')
    case 'read_error':
      return t('Failed to read image task response')
    case 'unrecognized_response':
      return t('Unrecognized image task response')
    case 'upstream_failure':
      return t('Upstream request failed')
    case 'request_failed':
      return t('Request failed')
    case 'task_failed':
      return t('Task failed')
    case 'strict_session':
      return t('Session behavior prevents switching channels')
    case 'attempt_budget_exhausted':
      return t('Total attempt budget exhausted')
    case 'upstream_budget_exhausted':
      return t('Budget exhausted · routing paused')
    case 'channel_test_unconfirmed':
      return t(
        'Image delivery could not be verified. Check usage logs before retrying.'
      )
    case 'image_delivery_invalid':
      return t('The returned image is missing, inaccessible or invalid.')
    case 'same_target_backoff':
      return t('Waiting before retrying the same channel and key')
    case 'retry_time_budget_exhausted':
      return t('Retry time budget exhausted')
    case 'image_request_refused':
      return t(
        'This upstream refused the image request; trying another channel'
      )
    case 'no_other_channel':
      return t('No other channel can take the request')
    case 'request_timeout':
      return t('Request timed out')
    case 'channel_error':
      return t('Channel error')
    case 'unrecognized_status':
      return t('Unrecognized status code')
    case 'task_accepted':
      return t('The task was accepted; submission cannot be replayed')
    case 'pinned_channel':
      return t('Fixed channel constraint')
    case 'local_rejection':
      return t('Request rejected locally')
    case 'non_retryable_error':
    case 'system_retry_exclusion':
      return t('System retry exclusion')
    case 'status_not_retryable':
      return t('Status is outside the retry rules')
    case 'retry_status_matched':
      return t('Status matches the retry rules')
    case 'session_rule_matched':
      return t('Session rule matched')
    case 'channel_selected':
      return t('Channel selected')
    case 'request_completed':
      return t('Request completed')
    case 'stream_not_successful':
      return t('Stream did not complete successfully')
    case 'client_disconnected':
      return t('Client disconnected before response delivery')
    case 'client':
      return t('Client')
    case 'channel':
      return t('Channel')
    case 'global':
      return t('Global default')
    case 'global_and_channel':
      return t('Global and channel settings')
    case 'session_rule':
      return t('Session rule')
    case 'system':
      return t('System constraint')
    case 'routing':
      return t('Channel selection')
    case 'upstream':
      return t('Upstream response')
    case 'transport':
      return t('Upstream connection')
    case 'local':
      return t('Local check')
    case 'channel_constraint':
      return t('Fixed channel constraint')
    case 'unchanged':
      return t('Unchanged')
    case 'channel_disable_requested':
      return t('Channel disable requested')
    case 'key_disable_requested':
      return t('Current key disable requested')
    case 'off':
    case '':
      return t('Do not keep sessions')
    case 'prefer':
      return t('Prefer the original channel, allow switching')
    case 'strict':
      return t('Require the original channel')
    default:
      return value
  }
}
