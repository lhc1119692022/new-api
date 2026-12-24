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
import { Command, X, User, Wallet, LogOut, ShieldCheck } from 'lucide-react'
import { useRef, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import { SignOutDialog } from '@/components/sign-out-dialog'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { UserAvatar } from '@/components/user-avatar'
import useDialogState from '@/hooks/use-dialog'
import { useIsSidebarModuleVisible } from '@/hooks/use-sidebar-config'
import { useUserDisplay } from '@/hooks/use-user-display'
import { cn } from '@/lib/utils'
import type { AuthUser } from '@/stores/auth-store'

import type { TopNavLink } from '../types'
import { CreationNavigation } from './creation-navigation'
import { HeaderNavLink } from './header-nav-link'

/**
 * Brand logo component with skeleton loading
 */
interface BrandLogoProps {
  homeUrl: string
  displayLogo: React.ReactNode
  displaySiteName?: string
  brandAriaLabel?: string
  loading: boolean
  logoLoaded: boolean
  onClick?: () => void
}

function BrandLogo({
  homeUrl,
  displayLogo,
  displaySiteName,
  brandAriaLabel,
  loading,
  logoLoaded,
  onClick,
}: BrandLogoProps) {
  const siteName = displaySiteName?.trim()

  if (!siteName) {
    return (
      <Link
        to={homeUrl}
        className='text-foreground inline-flex max-w-full min-w-0 items-center rounded-md py-1 transition-opacity hover:opacity-85'
        aria-label={brandAriaLabel}
        onClick={onClick}
      >
        {loading || !logoLoaded ? (
          <Skeleton className='h-5 w-28' />
        ) : (
          displayLogo
        )}
      </Link>
    )
  }

  return (
    <Link
      to={homeUrl}
      className='flex min-w-0 items-center gap-2 text-xl font-bold'
      aria-label={brandAriaLabel}
      onClick={onClick}
    >
      <div className='relative h-6 w-6 shrink-0'>
        {loading || !logoLoaded ? (
          <Skeleton className='absolute inset-0 rounded-full' />
        ) : null}
        {displayLogo}
      </div>
      {loading ? (
        <Skeleton className='h-5 w-20' />
      ) : (
        <span className='truncate'>{siteName}</span>
      )}
    </Link>
  )
}

const accountRowClass =
  'text-foreground hover:bg-accent border-border flex min-h-12 items-center gap-3 border-b px-3.5 transition-colors [&_svg]:text-muted-foreground'

/**
 * Mobile user profile section with navigation links
 */
interface MobileUserProfileProps {
  user: AuthUser | null
  onNavigate?: () => void
}

function MobileUserProfile({ user, onNavigate }: MobileUserProfileProps) {
  const { t } = useTranslation()
  const [signOutOpen, setSignOutOpen] = useDialogState()
  const { displayName, roleLabel } = useUserDisplay(user)
  const isSecurityVisible = useIsSidebarModuleVisible('/security')

  if (!user) return null

  return (
    <>
      {/* User info section - compact style matching navigation */}
      <div className='flex flex-col text-sm'>
        {/* User header - simplified */}
        <div className='border-border flex items-center gap-3 border-b px-3.5 pb-3'>
          <UserAvatar name={displayName} size='mobile' />
          <div className='flex flex-1 flex-col gap-0.5 overflow-hidden'>
            <p className='text-foreground truncate font-medium'>
              {displayName}
            </p>
            <div className='flex items-center gap-1.5'>
              <span className='text-muted-foreground text-xs'>{roleLabel}</span>
              {user.group && (
                <>
                  <span className='text-muted-foreground text-xs'>·</span>
                  <span className='text-muted-foreground text-xs'>
                    {String(user.group)}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Navigation links - same style as top nav */}
        <Link to='/profile' onClick={onNavigate} className={accountRowClass}>
          <User className='size-4' />
          {t('Profile')}
        </Link>

        {isSecurityVisible && (
          <Link to='/security' onClick={onNavigate} className={accountRowClass}>
            <ShieldCheck className='size-4' />
            {t('Security & Access')}
          </Link>
        )}

        <Link to='/wallet' onClick={onNavigate} className={accountRowClass}>
          <Wallet className='size-4' />
          {t('Wallet')}
        </Link>

        {/* Sign out - consistent style */}
        <Button
          variant='ghost'
          onClick={() => setSignOutOpen(true)}
          className='text-destructive hover:text-destructive/80 h-12 w-full justify-start gap-3 px-3.5 font-normal hover:bg-transparent'
        >
          <LogOut className='size-4' />
          {t('Sign out')}
        </Button>
      </div>

      <SignOutDialog open={!!signOutOpen} onOpenChange={setSignOutOpen} />
    </>
  )
}

/**
 * Mobile sign in button for unauthenticated users
 */
interface MobileSignInButtonProps {
  onNavigate?: () => void
}

function MobileSignInButton({ onNavigate }: MobileSignInButtonProps) {
  const { t } = useTranslation()
  return (
    <div className='grid grid-cols-2 gap-2'>
      <Button
        variant='secondary'
        className='h-11 w-full min-w-0'
        render={<Link to='/sign-in' onClick={onNavigate} />}
      >
        {t('Sign in')}
      </Button>
      <Button
        className='h-11 w-full min-w-0'
        render={<Link to='/sign-up' onClick={onNavigate} />}
      >
        {t('Sign up')}
      </Button>
    </div>
  )
}

/**
 * Mobile drawer component props
 */
export interface MobileDrawerProps {
  isOpen: boolean
  onClose: () => void
  homeUrl: string
  displayLogo: React.ReactNode
  displaySiteName?: string
  brandAriaLabel?: string
  loading: boolean
  logoLoaded: boolean
  mobileLinksList: TopNavLink[]
  creationActive?: boolean
  showAuthButtons: boolean
  user: AuthUser | null
  returnFocusRef?: RefObject<HTMLButtonElement | null>
  onOpenCommands?: () => void
  /** Marks the entry of the section the visitor is in. */
  isLinkActive?: (href: string) => boolean
}

/**
 * Mobile drawer component with bottom slide-up animation
 * Displays navigation links and user profile section
 */
export function MobileDrawer({
  isOpen,
  onClose,
  homeUrl,
  displayLogo,
  displaySiteName,
  brandAriaLabel,
  loading,
  logoLoaded,
  mobileLinksList,
  creationActive,
  showAuthButtons,
  user,
  returnFocusRef,
  onOpenCommands,
  isLinkActive,
}: MobileDrawerProps) {
  const { t } = useTranslation()
  const closeRef = useRef<HTMLButtonElement>(null)
  return (
    <Sheet
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <SheetContent
        side='bottom'
        showCloseButton={false}
        className='max-h-[85dvh] overflow-y-auto rounded-t-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))]'
        initialFocus={closeRef}
        finalFocus={returnFocusRef}
      >
        <SheetTitle className='sr-only'>{t('Navigation')}</SheetTitle>
        <div className='flex flex-col gap-4'>
          {/* Header with logo and close button */}
          <div className='flex items-center justify-between gap-2'>
            <BrandLogo
              homeUrl={homeUrl}
              displayLogo={displayLogo}
              displaySiteName={displaySiteName}
              brandAriaLabel={brandAriaLabel}
              loading={loading}
              logoLoaded={logoLoaded}
              onClick={onClose}
            />
            <Button
              variant='ghost'
              size='icon'
              onClick={onClose}
              className='hover:text-primary -my-1 -mr-1.5 size-10 shrink-0 cursor-pointer'
              aria-label={t('Close menu')}
              ref={closeRef}
            >
              <X className='size-5' />
            </Button>
          </div>

          {/* Navigation links */}
          <nav
            aria-label={t('Navigation')}
            className='border-border flex flex-col overflow-hidden rounded-xl border text-sm'
          >
            {loading && mobileLinksList.length === 0 ? (
              <div className='flex flex-col gap-1 p-2'>
                {Array.from({ length: 4 }, (_, i) => (
                  <Skeleton key={i} className='h-8 w-full' />
                ))}
              </div>
            ) : (
              mobileLinksList.map((link) => (
                <div
                  key={link.href}
                  className='border-border border-b last:border-b-0'
                >
                  {link.href === '/create' ? (
                    <CreationNavigation
                      mobile
                      link={link}
                      active={creationActive}
                      pricingLink={mobileLinksList.find(
                        (item) => item.href === '/pricing'
                      )}
                      onNavigate={onClose}
                    />
                  ) : (
                    <HeaderNavLink
                      link={link}
                      className={cn(
                        'text-foreground hover:bg-accent flex min-h-12 items-center px-3.5 transition-colors',
                        isLinkActive?.(link.href) && 'bg-accent font-medium'
                      )}
                      onNavigate={onClose}
                    />
                  )}
                </div>
              ))
            )}
          </nav>
          {onOpenCommands && (
            <Button
              variant='outline'
              className='h-11 [--btn-plate-line:var(--ring-strong)] [--btn-plate:var(--btn-white-bg)]'
              onClick={() => {
                onClose()
                onOpenCommands()
              }}
            >
              <Command className='size-4' aria-hidden='true' />
              {t('Command palette')}
            </Button>
          )}

          {/* User profile section */}
          {showAuthButtons &&
            (user ? (
              <MobileUserProfile user={user} onNavigate={onClose} />
            ) : (
              <MobileSignInButton onNavigate={onClose} />
            ))}
        </div>
      </SheetContent>
    </Sheet>
  )
}
