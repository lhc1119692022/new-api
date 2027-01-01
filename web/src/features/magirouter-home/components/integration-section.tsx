import { Link } from '@tanstack/react-router'
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  KeyRound,
  LayoutDashboard,
  UserRoundPlus,
  Wallet,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { ConnectionInstructions } from '@/components/connection-instructions'
import { getLobeIcon } from '@/lib/lobe-icon'

interface IntegrationSectionProps {
  isAuthenticated: boolean
}

const MODEL_BADGES = [
  { name: 'GPT', icon: 'OpenAI' },
  { name: 'Claude', icon: 'Claude.Color' },
  { name: 'Gemini', icon: 'Gemini.Color' },
  { name: 'DeepSeek', icon: 'DeepSeek.Color' },
  { name: 'Qwen', icon: 'Qwen.Color' },
  { name: 'Doubao', icon: 'Doubao.Color' },
  { name: 'GLM', icon: 'Zhipu.Color' },
  { name: 'Grok', icon: 'Grok' },
  { name: 'Kimi', icon: 'Kimi' },
] as const

type AppTile =
  | { name: string; kind: 'lobe'; icon: string }
  | { name: string; kind: 'asset'; src: string }

const APP_TILES: readonly AppTile[] = [
  { name: 'Magpie', kind: 'asset', src: '/magpie-icon.svg' },
  { name: 'CC Switch', kind: 'asset', src: '/cc-switch-icon.png' },
  { name: 'Codex', kind: 'lobe', icon: 'Codex.Color' },
  { name: 'Claude Code', kind: 'lobe', icon: 'ClaudeCode.Color' },
  { name: 'WorkBuddy', kind: 'lobe', icon: 'CodeBuddy.Color' },
  { name: '豆包工作', kind: 'lobe', icon: 'Doubao.Color' },
  { name: 'ZCode', kind: 'lobe', icon: 'ZAI' },
  { name: 'Qoder', kind: 'lobe', icon: 'Qoder.Color' },
  { name: 'DeepSeek Harness', kind: 'lobe', icon: 'DeepSeek.Color' },
] as const

export function IntegrationSection(props: IntegrationSectionProps) {
  const { t } = useTranslation()
  const AccountIcon = props.isAuthenticated ? LayoutDashboard : UserRoundPlus
  return (
    <section
      id='home-integration'
      className='el-section-md'
      aria-labelledby='home-integration-title'
    >
      <div className='el-container'>
        <div className='section-head'>
          <div className='flex flex-col gap-2'>
            <div className='section-heading-row'>
              <h2 className='el-h2' id='home-integration-title'>
                {t('Three steps to get started')}
              </h2>
              <span className='section-title-badge'>{t('Workflow')}</span>
            </div>
            <p className='el-body-sm max-w-160 text-pretty'>
              {t(
                'Use one account and one API key across leading models and AI apps.'
              )}
            </p>
          </div>
          <Link to='/docs' className='el-btn el-btn-lg el-btn-white'>
            {t('View full documentation')}
            <ArrowRight size={15} aria-hidden='true' />
          </Link>
        </div>

        <div className='flat-grid grid grid-cols-1 lg:grid-cols-3'>
          <article className='onboarding-card'>
            <header>
              <h3 className='onboarding-card-title'>
                <span className='onboarding-step-num tabular-nums'>1</span>{' '}
                {t('Create an account and top up')}
              </h3>
              <p className='onboarding-card-desc'>
                {t(
                  'Sign in and top up your wallet to start using paid models.'
                )}
              </p>
            </header>
            <div className='row-span-2 flex w-full max-w-64 flex-col justify-center gap-3 justify-self-center'>
              <Link
                to={props.isAuthenticated ? '/dashboard' : '/sign-up'}
                className='el-btn el-btn-xl el-btn-primary'
              >
                <AccountIcon size={18} aria-hidden='true' />
                {props.isAuthenticated
                  ? t('Go to Dashboard')
                  : t('Register an account')}
              </Link>
              <Link
                to={props.isAuthenticated ? '/wallet' : '/sign-in'}
                search={
                  props.isAuthenticated ? undefined : { redirect: '/wallet' }
                }
                className='el-btn el-btn-xl el-btn-white'
              >
                <Wallet size={18} aria-hidden='true' />
                {t('Online top-up')}
              </Link>
            </div>
          </article>

          <article className='onboarding-card'>
            <header>
              <h3 className='onboarding-card-title'>
                <span className='onboarding-step-num tabular-nums'>2</span>{' '}
                {t('Choose models & create key')}
              </h3>
              <p className='onboarding-card-desc'>
                {t(
                  'Choose your models and routes, then create one key to use them.'
                )}
              </p>
            </header>
            <div
              className='onboarding-model-cloud'
              role='group'
              aria-label={t('Supported model brands')}
            >
              {MODEL_BADGES.map((badge) => (
                <span key={badge.name} className='onboarding-model-pill'>
                  {getLobeIcon(badge.icon, 15)}
                  {badge.name}
                </span>
              ))}
            </div>
            <Link
              to={props.isAuthenticated ? '/keys' : '/sign-in'}
              search={props.isAuthenticated ? undefined : { redirect: '/keys' }}
              className='el-btn el-btn-md el-btn-white justify-self-center'
            >
              <KeyRound size={15} aria-hidden='true' />
              {t('Create API Key')}
              <ArrowUpRight size={14} aria-hidden='true' />
            </Link>
          </article>

          <article className='onboarding-card'>
            <header>
              <h3 className='onboarding-card-title'>
                <span className='onboarding-step-num tabular-nums'>3</span>{' '}
                {t('Connect your AI apps')}
              </h3>
              <p className='onboarding-card-desc'>
                {t(
                  'Send the instructions to your AI assistant. Enter your API key only on your device, never in chat.'
                )}
              </p>
            </header>
            <div
              className='onboarding-app-grid'
              role='group'
              aria-label={t('Supported AI apps')}
            >
              {APP_TILES.map((app) => (
                <span
                  key={app.name}
                  className='onboarding-app-tile'
                  role='img'
                  aria-label={app.name}
                  data-tooltip={app.name}
                >
                  {app.kind === 'lobe' ? (
                    getLobeIcon(app.icon, 24)
                  ) : (
                    <img
                      src={app.src}
                      alt=''
                      width={24}
                      height={24}
                      className='onboarding-app-asset'
                    />
                  )}
                </span>
              ))}
            </div>
            <div className='flex min-w-0 flex-wrap items-center justify-center gap-2'>
              <ConnectionInstructions />
              <Link to='/docs' className='el-btn el-btn-md el-btn-white'>
                <BookOpen size={15} aria-hidden='true' />
                {t('View setup guide')}
                <ArrowUpRight size={14} aria-hidden='true' />
              </Link>
            </div>
          </article>
        </div>
      </div>
    </section>
  )
}
