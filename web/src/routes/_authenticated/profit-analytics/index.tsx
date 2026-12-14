import { createFileRoute, redirect } from '@tanstack/react-router'
import z from 'zod'

import { ProfitAnalytics } from '@/features/profit-analytics'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/profit-analytics/')({
  validateSearch: z.object({
    user_id: z.number().int().positive().optional().catch(undefined),
  }),
  beforeLoad: () => {
    const { auth } = useAuthStore.getState()
    if ((auth.user?.role ?? 0) < ROLE.ADMIN) throw redirect({ to: '/403' })
  },
  component: ProfitPage,
})

function ProfitPage() {
  const { user_id } = Route.useSearch()
  return <ProfitAnalytics key={user_id} initialUserId={user_id} />
}
