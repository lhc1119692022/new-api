import { z } from 'zod'

const limitError =
  'Storage and download limits must be between 1 and 1048576 MiB'
const priceError = 'Invalid storage or download price'
const limit = z
  .number({ error: limitError })
  .int(limitError)
  .min(1, limitError)
  .max(1048576, limitError)
const price = z
  .number({ error: priceError })
  .min(0, priceError)
  .max(1000000, priceError)

export const mediaLimitSchema = z.object({
  storage_limit_mb: limit,
  // Older servers expose only the temporary storage limit.
  asset_storage_limit_mb: limit.optional(),
  daily_download_limit_mb: limit,
  storage_price_usd_per_gib_month: price,
  download_price_usd_per_gib: price,
})

export type MediaLimitValues = z.infer<typeof mediaLimitSchema>
