import { useRouter, useRouterState } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { GeneralError } from '@/features/errors/general-error'

import { SessionCheckError } from '../lib/session-check-error'

export function ProtectedRouteError({ error }: { error: unknown }) {
  if (!(error instanceof SessionCheckError)) {
    return <GeneralError error={error} />
  }
  return <SessionCheckNotice error={error} />
}

function SessionCheckNotice({ error }: { error: SessionCheckError }) {
  const { t } = useTranslation()
  const router = useRouter()
  const loading = useRouterState({ select: (state) => state.isLoading })
  const [now, setNow] = useState(Date.now)
  const seconds = Math.max(0, Math.ceil((error.retryAt - now) / 1000))
  useEffect(() => {
    if (!seconds) return
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.min(1000, error.retryAt - now)
    )
    return () => window.clearTimeout(timer)
  }, [seconds, error.retryAt, now])

  return (
    <main className='bg-background text-foreground flex min-h-svh items-center justify-center px-5'>
      <div className='grid max-w-md justify-items-center gap-4 text-center'>
        <h1 className='text-2xl font-semibold'>
          {error.rateLimited
            ? t('Too many requests')
            : t('Session check temporarily unavailable')}
        </h1>
        <p className='text-muted-foreground text-sm' role='status'>
          {seconds > 0
            ? t('We could not verify your session. Retry in {{seconds}} s.', {
                seconds,
              })
            : t(
                'We could not verify your session. Retry to continue on this page.'
              )}
        </p>
        <Button
          type='button'
          disabled={seconds > 0 || loading}
          onClick={() => void router.invalidate()}
        >
          {loading ? t('Loading') : t('Retry')}
        </Button>
      </div>
    </main>
  )
}
