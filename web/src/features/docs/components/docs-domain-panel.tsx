import { Loader2, Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  getLatencyColorClass,
  testUrlLatency,
} from '@/features/dashboard/lib/api-info'
import type { PingStatusMap } from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { getBgColorClass } from '@/lib/colors'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { DocsEntryEndpoint } from '../lib/docs-config'

export interface DocsDomainPanelProps {
  entries: DocsEntryEndpoint[]
}

export function DocsDomainPanel(props: DocsDomainPanelProps) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [measurements, setMeasurements] = useState<PingStatusMap>({})
  const inFlight = useRef(new Map<string, AbortController>())

  useEffect(() => {
    const activeUrls = new Set(props.entries.map((entry) => entry.url))
    for (const [url, controller] of inFlight.current.entries()) {
      if (!activeUrls.has(url)) {
        controller.abort()
        inFlight.current.delete(url)
      }
    }
  }, [props.entries])

  useEffect(() => {
    const controllers = inFlight.current
    return () => {
      for (const controller of controllers.values()) {
        controller.abort()
      }
      controllers.clear()
    }
  }, [])

  const measureUrl = async (url: string) => {
    if (inFlight.current.has(url)) return
    const controller = new AbortController()
    inFlight.current.set(url, controller)
    setMeasurements((prev) => ({
      ...prev,
      [url]: { latency: null, testing: true, error: false },
    }))
    try {
      const result = await testUrlLatency(url, controller.signal)
      if (!controller.signal.aborted) {
        setMeasurements((prev) => ({ ...prev, [url]: result }))
      }
    } finally {
      if (inFlight.current.get(url) === controller) {
        inFlight.current.delete(url)
      }
    }
  }

  const measureAll = async () => {
    const urls = [...new Set(props.entries.map((entry) => entry.url))]
    await Promise.all(urls.map((url) => measureUrl(url)))
  }

  const anyTesting = props.entries.some(
    (entry) => measurements[entry.url]?.testing
  )

  return (
    <section
      id='doc-sec-domains'
      className='docs-section-block scroll-mt-28'
      aria-label='可用域名列表'
    >
      <div className='docs-section-head'>
        <h2>可用域名</h2>
        {props.entries.length > 1 && (
          <Button
            type='button'
            variant='ghost'
            size='sm'
            disabled={anyTesting}
            onClick={() => void measureAll()}
          >
            {anyTesting ? (
              <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
            ) : (
              <Zap className='size-3.5' aria-hidden='true' />
            )}
            <span>{anyTesting ? '测速中…' : '全部测速'}</span>
          </Button>
        )}
      </div>

      <p className='docs-section-hint'>所有域名共用同一账号、密钥与余额。</p>

      <div className='docs-table-wrap'>
        <table className='docs-domain-table'>
          <thead>
            <tr>
              <th className='docs-domain-col-route'>线路</th>
              <th className='docs-domain-col-url'>接口地址</th>
              <th className='docs-domain-col-scene'>适用环境</th>
              <th className='docs-domain-col-actions'>操作</th>
            </tr>
          </thead>
          <tbody>
            {props.entries.map((entry) => {
              const status = measurements[entry.url]
              const isTesting = Boolean(status?.testing)
              const hasLatency =
                !isTesting && typeof status?.latency === 'number'
              const isError = !isTesting && Boolean(status?.error)
              const formattedLatency = hasLatency
                ? `${formatNumber(status.latency ?? 0, locale)} ms`
                : ''

              let pingLabel = '测速'
              if (isTesting) pingLabel = '测速中…'
              else if (hasLatency) pingLabel = formattedLatency
              else if (isError) pingLabel = '失败'

              return (
                <tr key={entry.url}>
                  <td className='docs-domain-col-route'>
                    <div className='docs-domain-route-cell'>
                      {entry.color && (
                        <span
                          aria-hidden='true'
                          className={cn(
                            'size-2 shrink-0 rounded-full',
                            getBgColorClass(entry.color)
                          )}
                        />
                      )}
                      <span className='docs-domain-name'>{entry.label}</span>
                      {entry.isDefault && (
                        <Badge
                          variant='secondary'
                          className='docs-domain-badge'
                        >
                          默认
                        </Badge>
                      )}
                    </div>
                  </td>
                  <td className='docs-domain-col-url'>
                    <code className='docs-domain-url'>{entry.url}</code>
                  </td>
                  <td className='docs-domain-col-scene'>{entry.scene}</td>
                  <td className='docs-domain-col-actions'>
                    <div className='docs-domain-actions'>
                      <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        disabled={isTesting}
                        aria-label={`测试延迟：${entry.url}`}
                        onClick={() => void measureUrl(entry.url)}
                        className={cn(
                          hasLatency &&
                            getLatencyColorClass(status.latency ?? 0),
                          isError && 'text-destructive hover:text-destructive'
                        )}
                      >
                        {isTesting ? (
                          <Loader2
                            className='size-3.5 animate-spin'
                            aria-hidden='true'
                          />
                        ) : (
                          <Zap className='size-3.5' aria-hidden='true' />
                        )}
                        <span className='tabular-nums'>{pingLabel}</span>
                      </Button>
                      <CopyButton
                        value={entry.url}
                        variant='outline'
                        size='sm'
                        tooltip='复制域名'
                        aria-label={`复制域名：${entry.url}`}
                      >
                        <span>复制</span>
                      </CopyButton>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
