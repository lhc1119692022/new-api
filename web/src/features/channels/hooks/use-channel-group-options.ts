import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useConfiguredGroupOrder } from '@/hooks/use-group-order'
import { toIntlLocale } from '@/i18n/languages'
import { sortGroupNamesByOrder } from '@/lib/group-order'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getGroups } from '../api'
import { formatChannelRatio } from '../lib/channel-ratio'

export function useChannelGroupOptions(
  enabled: boolean,
  selected?: readonly string[]
) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const order = useConfiguredGroupOrder()
  const { data: groupsData, isLoading: isLoadingGroups } = useQuery({
    queryKey: ['groups', 'billing'],
    queryFn: async () => requireServerSuccess(await getGroups()),
    enabled,
  })
  const groupOptions = useMemo(() => {
    if (!groupsData?.data) return []
    const groups = new Set([...groupsData.data, ...(selected ?? [])])
    return sortGroupNamesByOrder([...groups], order).map((group) => {
      const ratio = formatChannelRatio(groupsData.group_ratio?.[group], locale)
      return { value: group, label: ratio ? `${group} ${ratio}` : group }
    })
  }, [groupsData, selected, order, locale])

  return { groupOptions, groupsData, isLoadingGroups }
}
