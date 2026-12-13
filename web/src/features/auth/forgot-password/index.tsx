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
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { AuthLayout } from '../auth-layout'
import { sanitizeAuthRedirect } from '../lib/auth-redirect'
import { ForgotPasswordForm } from './components/forgot-password-form'

export function ForgotPassword(props: { redirectTo?: string }) {
  const { t } = useTranslation()
  const redirect =
    sanitizeAuthRedirect(props.redirectTo, window.location.origin) ?? undefined
  return (
    <AuthLayout>
      <div className='w-full space-y-4'>
        <div className='mb-8 space-y-3 text-center'>
          <h2 className='text-2xl font-semibold tracking-tight'>
            {t('Forgot password')}
          </h2>
          <p className='text-muted-foreground text-sm'>
            {t(
              'Enter your registered email and we will send you a link to reset your password.'
            )}
          </p>
        </div>
        <ForgotPasswordForm redirectTo={redirect} />
        <Link
          to='/sign-in'
          search={{ redirect }}
          className='block text-center text-sm underline'
        >
          {t('Back to login')}
        </Link>
        <p className='text-muted-foreground text-center text-sm'>
          {t("Don't have an account?")}{' '}
          <Link
            to='/sign-up'
            search={{ redirect }}
            className='hover:text-primary font-medium underline underline-offset-4'
          >
            {t('Sign up')}
          </Link>
        </p>
      </div>
    </AuthLayout>
  )
}
