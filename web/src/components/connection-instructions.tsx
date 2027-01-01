import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Textarea } from '@/components/ui/textarea'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { CANONICAL_ORIGIN } from '@/hooks/use-route-seo'

// The prompt goes to another app. Never interpolate location, account or key data.
export function ConnectionInstructions() {
  const { t } = useTranslation()
  const [showFallback, setShowFallback] = useState(false)
  const { copyToClipboard, copiedText } = useCopyToClipboard()
  const prompt = t(
    'Read {{url}} and help me connect MagiRouter to my current AI app. If my app, model and key all support both OpenAI Responses and Chat Completions, prefer OpenAI Responses unless I explicitly choose otherwise. Keep my existing settings, ask before making changes or testing, and report the result. Never ask for my API key in chat.',
    {
      url: `${CANONICAL_ORIGIN}/connect.txt`,
      interpolation: { escapeValue: false },
    }
  )

  return (
    <>
      <CopyButton
        variant='default'
        size='default'
        className='el-btn el-btn-md el-btn-primary max-w-full'
        aria-label={t('Copy setup instructions')}
        value={prompt}
        copied={copiedText === prompt}
        onCopy={async (value) =>
          setShowFallback(!(await copyToClipboard(value)))
        }
      >
        <span className='leading-tight wrap-anywhere whitespace-normal'>
          {t('Copy setup instructions')}
        </span>
      </CopyButton>
      {showFallback && (
        <Textarea
          readOnly
          rows={4}
          aria-label={t('Select and copy the instructions manually')}
          value={prompt}
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </>
  )
}
