import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react'

import { cn } from '@/lib/utils'

import type { DocsCalloutTone } from '../data/docs-data'

export interface DocsCalloutProps {
  tone: DocsCalloutTone
  title: string
  body: string
  className?: string
}

function CalloutIcon(props: { tone: DocsCalloutTone }) {
  if (props.tone === 'warning') {
    return (
      <AlertTriangle
        className='docs-callout-icon'
        size={18}
        aria-hidden='true'
      />
    )
  }
  if (props.tone === 'success') {
    return (
      <CheckCircle2
        className='docs-callout-icon'
        size={18}
        aria-hidden='true'
      />
    )
  }
  if (props.tone === 'danger') {
    return (
      <AlertCircle className='docs-callout-icon' size={18} aria-hidden='true' />
    )
  }
  return <Info className='docs-callout-icon' size={18} aria-hidden='true' />
}

export function DocsCallout(props: DocsCalloutProps) {
  return (
    <div
      className={cn('docs-callout', `is-${props.tone}`, props.className)}
      role={
        props.tone === 'warning' || props.tone === 'danger' ? 'alert' : 'note'
      }
    >
      <CalloutIcon tone={props.tone} />
      <div className='docs-callout-content'>
        <div className='docs-callout-title'>{props.title}</div>
        <p className='docs-callout-body'>{props.body}</p>
      </div>
    </div>
  )
}
