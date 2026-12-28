import { ModelDetailsDrawer } from '@/features/pricing/components/model-details'
import { DEFAULT_TOKEN_UNIT } from '@/features/pricing/constants'
import type { usePricingData } from '@/features/pricing/hooks'
import type { SupportedParameter } from '@/features/pricing/lib/mock-stats'
import type { PricingModel } from '@/features/pricing/types'

export function PlaygroundModelDetails(props: {
  model: PricingModel
  catalog: ReturnType<typeof usePricingData>
  onClose: () => void
  chatParameters?: SupportedParameter[]
}) {
  return (
    <ModelDetailsDrawer
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
      model={props.model}
      groupRatio={props.catalog.groupRatio}
      usableGroup={props.catalog.usableGroup}
      autoGroups={props.catalog.autoGroups}
      priceRate={props.catalog.priceRate}
      usdExchangeRate={props.catalog.usdExchangeRate}
      tokenUnit={DEFAULT_TOKEN_UNIT}
      endpointMap={
        props.catalog.endpointMap as Record<
          string,
          { path?: string; method?: string }
        >
      }
      hideEstimates
      chatParameters={props.chatParameters}
    />
  )
}
