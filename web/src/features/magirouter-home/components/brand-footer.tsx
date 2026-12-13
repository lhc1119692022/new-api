import { Link, useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { HtmlContent } from '@/components/html-content'
import { LanguageSwitcher } from '@/components/language-switcher'
import {
  LegalLinks,
  ProjectAttribution,
  SupportContactLink,
} from '@/components/layout/components/footer'
import { MagiRouterWordmark } from '@/components/layout/components/magirouter-wordmark'
import { useStatus } from '@/hooks/use-status'
import { useSystemConfig } from '@/hooks/use-system-config'
import { getDocumentationLink } from '@/lib/documentation-link'
import { parseHeaderNavModules } from '@/lib/nav-modules'
import { useAuthStore } from '@/stores/auth-store'

export function BrandFooter() {
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { status } = useStatus()
  const modules = parseHeaderNavModules(status?.HeaderNavModules)
  const { systemName, footerHtml } = useSystemConfig()
  const { auth } = useAuthStore()
  const isAuthenticated = Boolean(auth.user)
  const displayName = systemName || 'MagiRouter'
  const currentYear = new Date().getFullYear()

  const docs = getDocumentationLink(status?.docs_link)

  const goProtected = (target: string) => {
    if (isAuthenticated) {
      void navigate({ to: target })
    } else {
      void navigate({ to: '/sign-in', search: { redirect: target } })
    }
  }

  return (
    <footer className='el-footer' id='site-footer'>
      <div className='el-container @container'>
        <div className='footer-cols'>
          <div>
            <Link to='/' className='brand-lockup' aria-label={displayName}>
              <MagiRouterWordmark height={22} />
            </Link>
            <p className='el-body-sm' style={{ marginTop: 12, maxWidth: 240 }}>
              {t(
                'One gateway for OpenAI Responses, Chat Completions, Anthropic Messages and Gemini.'
              )}
            </p>
          </div>

          <div>
            <div className='el-eyebrow'>{t('Product')}</div>
            <ul className='footer-list'>
              {modules.pricing.enabled && (
                <li>
                  <Link to='/pricing'>{t('Model Square')}</Link>
                </li>
              )}
              {modules.home && (
                <li>
                  <a href='/#home-billing'>{t('Platform billing')}</a>
                </li>
              )}
              {modules.creation && (
                <li>
                  <button type='button' onClick={() => goProtected('/create')}>
                    {t('AI Studio')}
                  </button>
                </li>
              )}
              {modules.console && (
                <li>
                  <button
                    type='button'
                    onClick={() => goProtected('/dashboard')}
                  >
                    {t('Console')}
                  </button>
                </li>
              )}
            </ul>
          </div>

          <div>
            <div className='el-eyebrow'>{t('Developers')}</div>
            <ul className='footer-list'>
              {modules.home && (
                <li>
                  <a href='/#home-integration'>{t('Quickstart')}</a>
                </li>
              )}
              {modules.docs && (
                <li>
                  {docs.external ? (
                    <a
                      href={docs.href}
                      target='_blank'
                      rel='noopener noreferrer'
                    >
                      {t('Developer documentation')}
                    </a>
                  ) : (
                    <Link to='/docs' search={docs.search} hash={docs.hash}>
                      {t('Developer documentation')}
                    </Link>
                  )}
                </li>
              )}
              <li>
                <a
                  href='https://ccswitch.io'
                  target='_blank'
                  rel='noopener noreferrer'
                >
                  {t('CC Switch setup')}
                </a>
              </li>
              {modules.rankings.enabled && (
                <li>
                  <Link to='/rankings'>{t('Rankings')}</Link>
                </li>
              )}
            </ul>
          </div>

          <div>
            <div className='el-eyebrow'>{t('Platform & Legal')}</div>
            <ul className='footer-list'>
              {modules.about && (
                <li>
                  <Link to='/about'>{t('Timeline')}</Link>
                </li>
              )}
              <li>
                <Link to='/user-agreement'>{t('Terms of Service')}</Link>
              </li>
              <li>
                <Link to='/privacy-policy'>{t('Privacy Policy')}</Link>
              </li>
              <li>
                <SupportContactLink />
              </li>
            </ul>
          </div>
        </div>

        {footerHtml && (
          <HtmlContent
            content={footerHtml}
            className='custom-footer text-muted-foreground mt-8 text-[13px]'
          />
        )}

        <div className='mt-10 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-3 border-t-(length:--hairline) border-(--divider-color) pt-5 text-[12.5px] text-(--ink-muted) @5xl:grid-cols-[1fr_auto_auto]'>
          <div className='contents @lg:flex @lg:flex-wrap @lg:items-center @lg:gap-x-4 @lg:gap-y-1'>
            <span className='wrap-anywhere'>
              © {currentYear} {displayName}
            </span>
            <div className='order-1 col-span-full flex flex-wrap items-center gap-2 empty:hidden'>
              <LegalLinks />
            </div>
          </div>
          <div className='order-last col-span-full text-xs @5xl:order-none @5xl:col-span-1'>
            <ProjectAttribution currentYear={currentYear} inline />
          </div>
          <LanguageSwitcher />
        </div>
      </div>
    </footer>
  )
}
