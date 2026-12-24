import { useNavigate } from '@tanstack/react-router'
import { LogIn } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { SidebarNavigation } from '@/components/layout/components/app-sidebar'
import { Button } from '@/components/ui/button'
import { Sidebar, SidebarProvider } from '@/components/ui/sidebar'
import { useAuthStore } from '@/stores/auth-store'

export function CatalogNavigation(props: {
  collapsed: boolean
  drawerOpen: boolean
  onDrawerOpenChange: (open: boolean) => void
  loading: boolean
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const signedIn = useAuthStore((state) => Boolean(state.auth.user))

  return (
    <SidebarProvider
      className='models-sidebar min-h-0 w-auto shrink-0'
      open={!props.collapsed}
      openMobile={props.drawerOpen}
      onOpenMobileChange={props.onDrawerOpenChange}
      keyboardShortcut={false}
    >
      <Sidebar
        id='console-navigation'
        role='complementary'
        aria-label={t('Console')}
        aria-busy={props.loading}
        collapsible='icon'
      >
        <div
          className='contents'
          inert={props.loading}
          aria-hidden={props.loading}
        >
          <SidebarNavigation />
          {!signedIn && (
            <div className='sidebar-footer'>
              <Button
                type='button'
                className='sidebar-login-btn'
                aria-label={t('Log in / Register')}
                title={t('Log in / Register')}
                onClick={() => void navigate({ to: '/sign-in' })}
              >
                <LogIn className='size-4 shrink-0' />
                <span className='group-data-[collapsible=icon]:hidden'>
                  {t('Log in / Register')}
                </span>
              </Button>
            </div>
          )}
        </div>
      </Sidebar>
    </SidebarProvider>
  )
}
