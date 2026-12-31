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
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useIsAdmin } from '@/hooks/use-admin'
import { useModelContractEvents } from '@/hooks/use-model-contract-events'
import { useStatus } from '@/hooks/use-status'
import { withGroupContract } from '@/lib/model-contract'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getPricing } from '../api'
import { withVideoCatalogLimits } from '../lib/video-guide'
import type { PricingModel, PricingVendor } from '../types'

const EMPTY_AUTO_GROUPS: string[] = []
const EMPTY_VENDORS: PricingVendor[] = []

/** 按中转站的可售分组组织公开选项，不代表任一密钥的执行权限。 */
export function groupPricingModels(
  models: readonly PricingModel[],
  groups: readonly string[],
  autoGroups: readonly string[]
): Map<string, PricingModel[]> {
  const names = new Set([...groups, ...autoGroups])
  for (const model of models) {
    for (const name of model.enable_groups ?? []) names.add(name)
    for (const variant of model.model_contract?.variants ?? []) {
      names.add(variant.group)
    }
  }
  if (autoGroups.length) names.add('auto')
  const result = new Map<string, PricingModel[]>()
  for (const group of names) {
    const options: PricingModel[] = []
    for (const model of models) {
      const enabled = model.enable_groups ?? []
      const auto = group === 'auto' && autoGroups.length > 0
      if (
        !enabled.includes('all') &&
        !enabled.includes(group) &&
        !(auto && autoGroups.some((name) => enabled.includes(name)))
      ) {
        continue
      }
      const selected =
        auto && model.model_contract?.group_scoped
          ? autoGroups.find((name) =>
              model.model_contract?.variants.some((item) => item.group === name)
            )
          : group
      if (!selected) continue
      let scoped = withGroupContract(model, selected)
      if (auto && scoped.model_contract) {
        const contract = scoped.model_contract
        const variants = autoGroups.flatMap((name) =>
          contract.variants.filter(
            (item) =>
              item.group === name &&
              (enabled.includes('all') || enabled.includes(name))
          )
        )
        scoped = withGroupContract({
          ...model,
          model_contract: { ...contract, variants },
        })
      }
      if (!scoped.model_contract || scoped.model_contract.variants.length) {
        options.push(scoped)
      }
    }
    result.set(group, options)
  }
  return result
}

export function usePricingData(enabled = true, forUsageLogs = false) {
  useModelContractEvents(enabled)
  const { status } = useStatus()
  const includeRouteIdentity = useIsAdmin() && forUsageLogs
  const { t } = useTranslation()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: includeRouteIdentity ? ['pricing', 'admin-logs'] : ['pricing'],
    queryFn: async () =>
      requireServerSuccess(await getPricing(includeRouteIdentity)),
    staleTime: 5 * 60 * 1000,
    enabled,
  })

  // Ensure rates never reach zero to prevent division errors
  const priceRate = useMemo(
    () => Math.max((status?.price as number) ?? 1, 0.001),
    [status?.price]
  )
  const usdExchangeRate = useMemo(
    () => Math.max((status?.usd_exchange_rate as number) ?? priceRate, 0.001),
    [status?.usd_exchange_rate, priceRate]
  )

  // Vendor metadata enriches the catalog; it does not grant access to a model.
  const vendors = Array.isArray(data?.vendors) ? data.vendors : EMPTY_VENDORS
  const modelsReady = Array.isArray(data?.data)
  const models = useMemo(() => {
    if (!modelsReady) return []

    const vendorMap = new Map(vendors.map((v) => [v.id, v]))

    return data.data.map((model) => {
      const vendor = model.vendor_id
        ? vendorMap.get(model.vendor_id)
        : undefined
      return withGroupContract({
        ...withVideoCatalogLimits(model, t),
        key: model.model_name,
        vendor_name: vendor?.name ?? model.vendor_name,
        vendor_icon: vendor?.icon ?? model.vendor_icon,
        vendor_description: vendor?.description ?? model.vendor_description,
        group_ratio: data.group_ratio,
      })
    })
  }, [data, modelsReady, vendors, t])

  const modelsByGroup = useMemo(
    () =>
      groupPricingModels(
        models,
        Object.keys(data?.usable_group ?? {}),
        data?.auto_groups ?? []
      ),
    [models, data?.usable_group, data?.auto_groups]
  )

  // A legacy catalog can list models without a usable_group dictionary.
  // The key's own permission query is still required before submission.
  return {
    models,
    modelsReady,
    modelsByGroup,
    vendors,
    groupRatio: data?.group_ratio ?? {},
    usableGroup: data?.usable_group ?? {},
    endpointMap: data?.supported_endpoint ?? {},
    autoGroups: data?.auto_groups ?? EMPTY_AUTO_GROUPS,
    catalogReady: modelsReady && data.usable_group != null,
    modelOrder: data?.model_order,
    isLoading,
    error,
    refetch,
    priceRate,
    usdExchangeRate,
  }
}
