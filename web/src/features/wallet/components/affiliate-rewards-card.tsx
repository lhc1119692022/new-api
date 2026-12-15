/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatQuota } from '@/lib/format'

import type { UserWalletData } from '../types'

interface AffiliateRewardsCardProps {
  user: UserWalletData | null
  affiliateLink: string
  onTransfer: () => void
  complianceConfirmed?: boolean
  loading?: boolean
}

export function AffiliateRewardsCard({
  user,
  affiliateLink,
  onTransfer,
  complianceConfirmed = true,
  loading,
}: AffiliateRewardsCardProps) {
  const { t } = useTranslation()
  if (loading) {
    return (
      <div className='el-console-card @container'>
        <div className='grid grid-cols-1 gap-4 @min-[44rem]:grid-cols-[1fr_0.72fr_1.15fr] @min-[44rem]:items-center'>
          <div>
            <Skeleton className='h-5 w-32' />
            <Skeleton className='mt-2 h-4 w-48' />
          </div>
          <Skeleton className='h-14 rounded-lg' />
          <Skeleton className='h-10 rounded-lg' />
        </div>
      </div>
    )
  }

  const hasRewards = (user?.aff_quota ?? 0) > 0

  return (
    <section className='el-console-card @container'>
      <div className='grid grid-cols-1 gap-3 sm:gap-4 @min-[44rem]:grid-cols-[minmax(200px,1fr)_minmax(180px,0.65fr)_minmax(280px,1fr)] @min-[44rem]:items-center'>
        <div className='min-w-0'>
          <h3 className='el-console-card-title truncate'>
            {t('Referral Program')}
          </h3>
          <p className='el-console-card-sub line-clamp-1'>
            {t(
              'Share your link to earn rewards and transfer them to your balance anytime.'
            )}
          </p>
        </div>

        <div className='grid grid-cols-3 gap-1.5 text-center'>
          {[
            [t('Pending'), formatQuota(user?.aff_quota ?? 0)],
            [t('Total Earned'), formatQuota(user?.aff_history_quota ?? 0)],
            [t('Invites'), String(user?.aff_count ?? 0)],
          ].map(([label, value]) => (
            <div key={label}>
              <div className='truncate text-[11px] font-medium text-[var(--ink-muted)]'>
                {label}
              </div>
              <div className='mt-0.5 truncate font-mono text-sm font-medium text-[var(--ink-strong)] tabular-nums'>
                {value}
              </div>
            </div>
          ))}
        </div>

        <div className='flex min-w-0 flex-wrap items-center gap-2'>
          <div className='billing-input-box h-9 min-w-0'>
            <input value={affiliateLink} readOnly className='text-xs' />
          </div>
          <CopyButton
            value={affiliateLink}
            variant='outline'
            className='bg-background size-9 shrink-0'
            iconClassName='size-4'
            tooltip={t('Copy referral link')}
            aria-label={t('Copy referral link')}
          />
          {hasRewards && (
            <button
              type='button'
              onClick={onTransfer}
              disabled={!complianceConfirmed}
              className='el-btn el-btn-sm el-btn-primary shrink-0'
            >
              {t('Transfer to Balance')}
            </button>
          )}
        </div>
        {!complianceConfirmed ? (
          <p className='text-muted-foreground col-span-full text-xs'>
            {t(
              'Referral reward transfer is disabled until the administrator confirms compliance terms.'
            )}
          </p>
        ) : null}
      </div>
    </section>
  )
}
