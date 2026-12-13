import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { BasicAuthSection } from '../basic-auth-section'

afterEach(cleanup)

test('email verification stays on and locked when loading legacy settings', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BasicAuthSection
        defaultValues={{
          PasswordLoginEnabled: true,
          PasswordRegisterEnabled: true,
          EmailVerificationEnabled: false,
          RegisterEnabled: true,
          EmailDomainRestrictionEnabled: false,
          EmailAliasRestrictionEnabled: false,
          EmailDomainWhitelist: '',
        }}
      />
    </QueryClientProvider>
  )
  const verification = screen.getByRole('switch', {
    name: 'Email Verification',
  })
  expect(verification).toBeChecked()
  expect(verification).toHaveAttribute('aria-disabled', 'true')
})
