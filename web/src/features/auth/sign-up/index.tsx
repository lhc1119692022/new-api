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
import { Link, useSearch } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { SitePopupHost } from '@/components/site-popup-host'

import { AuthLayout } from '../auth-layout'
import { sanitizeAuthRedirect } from '../lib/auth-redirect'
import { SignUpForm } from './components/sign-up-form'

export function SignUp() {
  const { t } = useTranslation()
  const { redirect } = useSearch({ from: '/(auth)/sign-up' })
  const redirectTo =
    sanitizeAuthRedirect(redirect, window.location.origin) ?? undefined

  return (
    <AuthLayout>
      <div className='w-full space-y-4'>
        <h2 className='mb-8 text-center text-2xl font-semibold tracking-tight'>
          {t('Create an account')}
        </h2>
        <SignUpForm redirectTo={redirectTo} />
        <p className='text-muted-foreground flex items-baseline justify-center gap-2 text-sm'>
          {t('Already have an account?')}
          <Link
            to='/sign-in'
            search={{ redirect: redirectTo }}
            className='text-foreground shrink-0 font-semibold underline underline-offset-4'
          >
            {t('Sign in')}
          </Link>
        </p>
      </div>
      <SitePopupHost trigger='sign_up' />
    </AuthLayout>
  )
}
