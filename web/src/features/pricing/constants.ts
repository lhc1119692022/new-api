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
import type { TFunction } from 'i18next'

import type { PriceMode, TokenUnit } from './types'

// ----------------------------------------------------------------------------
// Pricing Constants
// ----------------------------------------------------------------------------

/** Sort options for pricing models */
export const SORT_OPTIONS = {
  RECOMMENDED: 'recommended',
  MOST_REQUESTS: 'requests',
  MOST_TOKENS: 'tokens',
  VENDOR: 'vendor',
  TIME_DESC: 'time-desc',
  TIME_ASC: 'time-asc',
  PRICE_ASC: 'price-asc',
  PRICE_DESC: 'price-desc',
  NAME: 'name',
  NAME_DESC: 'name-desc',
  INPUT_PRICE_LOW: 'input-price-low',
  INPUT_PRICE_HIGH: 'input-price-high',
  OUTPUT_PRICE_LOW: 'output-price-low',
  OUTPUT_PRICE_HIGH: 'output-price-high',
  REQUEST_PRICE_LOW: 'request-price-low',
  REQUEST_PRICE_HIGH: 'request-price-high',
} as const

export type SortOption = (typeof SORT_OPTIONS)[keyof typeof SORT_OPTIONS]

/** Sorts that follow the model order sent with the pricing data. */
export const MODEL_ORDER_SORTS: ReadonlySet<string> = new Set([
  SORT_OPTIONS.RECOMMENDED,
  SORT_OPTIONS.MOST_REQUESTS,
  SORT_OPTIONS.MOST_TOKENS,
])

export type CatalogSortIconKind =
  | 'recommended'
  | 'requests'
  | 'tokens'
  | 'vendor'
  | 'desc'
  | 'asc'
  | 'name-asc'
  | 'name-desc'

export type CatalogSortOptionConfig = {
  value: SortOption
  labelKey:
    | 'Recommended'
    | 'Most requests'
    | 'Most tokens'
    | 'Manufacturer'
    | 'Time'
    | 'Price'
    | 'Name'
  tooltipKey:
    | 'Recommended'
    | 'Most requests'
    | 'Most tokens'
    | 'Manufacturer order (Name: Z to A)'
    | 'Newest first'
    | 'Oldest first'
    | 'Price: Low to High'
    | 'Price: High to Low'
    | 'Name: A to Z'
    | 'Name: Z to A'
  icon: CatalogSortIconKind
}

export const DEFAULT_CATALOG_SORT: SortOption = SORT_OPTIONS.MOST_REQUESTS

export const CATALOG_SORT_OPTIONS: readonly CatalogSortOptionConfig[] = [
  {
    value: SORT_OPTIONS.RECOMMENDED,
    labelKey: 'Recommended',
    tooltipKey: 'Recommended',
    icon: 'recommended',
  },
  {
    value: SORT_OPTIONS.MOST_REQUESTS,
    labelKey: 'Most requests',
    tooltipKey: 'Most requests',
    icon: 'requests',
  },
  {
    value: SORT_OPTIONS.MOST_TOKENS,
    labelKey: 'Most tokens',
    tooltipKey: 'Most tokens',
    icon: 'tokens',
  },
  {
    value: SORT_OPTIONS.VENDOR,
    labelKey: 'Manufacturer',
    tooltipKey: 'Manufacturer order (Name: Z to A)',
    icon: 'vendor',
  },
  {
    value: SORT_OPTIONS.TIME_DESC,
    labelKey: 'Time',
    tooltipKey: 'Newest first',
    icon: 'desc',
  },
  {
    value: SORT_OPTIONS.TIME_ASC,
    labelKey: 'Time',
    tooltipKey: 'Oldest first',
    icon: 'asc',
  },
  {
    value: SORT_OPTIONS.PRICE_ASC,
    labelKey: 'Price',
    tooltipKey: 'Price: Low to High',
    icon: 'asc',
  },
  {
    value: SORT_OPTIONS.PRICE_DESC,
    labelKey: 'Price',
    tooltipKey: 'Price: High to Low',
    icon: 'desc',
  },
  {
    value: SORT_OPTIONS.NAME,
    labelKey: 'Name',
    tooltipKey: 'Name: A to Z',
    icon: 'name-asc',
  },
  {
    value: SORT_OPTIONS.NAME_DESC,
    labelKey: 'Name',
    tooltipKey: 'Name: Z to A',
    icon: 'name-desc',
  },
] as const

export const PRICE_MODES = {
  YOURS: 'yours',
  OFFICIAL: 'official',
} as const satisfies Record<string, PriceMode>

export function getSortLabels(t: TFunction): Record<SortOption, string> {
  return {
    [SORT_OPTIONS.RECOMMENDED]: t('Recommended'),
    [SORT_OPTIONS.MOST_REQUESTS]: t('Most requests'),
    [SORT_OPTIONS.MOST_TOKENS]: t('Most tokens'),
    [SORT_OPTIONS.VENDOR]: t('Manufacturer order (Name: Z to A)'),
    [SORT_OPTIONS.TIME_DESC]: t('Newest first'),
    [SORT_OPTIONS.TIME_ASC]: t('Oldest first'),
    [SORT_OPTIONS.PRICE_ASC]: t('Price: Low to High'),
    [SORT_OPTIONS.PRICE_DESC]: t('Price: High to Low'),
    [SORT_OPTIONS.NAME]: t('Name'),
    [SORT_OPTIONS.NAME_DESC]: t('Name: Z to A'),
    [SORT_OPTIONS.INPUT_PRICE_LOW]: t('Input Price: Low to High'),
    [SORT_OPTIONS.INPUT_PRICE_HIGH]: t('Input Price: High to Low'),
    [SORT_OPTIONS.OUTPUT_PRICE_LOW]: t('Output Price: Low to High'),
    [SORT_OPTIONS.OUTPUT_PRICE_HIGH]: t('Output Price: High to Low'),
    [SORT_OPTIONS.REQUEST_PRICE_LOW]: t('Per-request Price: Low to High'),
    [SORT_OPTIONS.REQUEST_PRICE_HIGH]: t('Per-request Price: High to Low'),
  }
}

/** Filter values */
export const FILTER_ALL = 'all'

/** Quota type options */
export const QUOTA_TYPES = {
  ALL: 'all',
  TOKEN: 'token',
  REQUEST: 'request',
  TASK: 'task',
  SECOND: 'second',
  VIDEO: 'video',
} as const

export type QuotaTypeOption = (typeof QUOTA_TYPES)[keyof typeof QUOTA_TYPES]

export const PRICING_QUOTA_FACETS = Object.values(QUOTA_TYPES).filter(
  (type) => type !== QUOTA_TYPES.ALL
)

/** Quota type labels */
export function getQuotaTypeLabels(
  t: TFunction
): Record<QuotaTypeOption, string> {
  return {
    [QUOTA_TYPES.ALL]: t('All Models'),
    [QUOTA_TYPES.TOKEN]: t('Token-based'),
    [QUOTA_TYPES.REQUEST]: t('Per Request'),
    [QUOTA_TYPES.TASK]: t('Task billing'),
    [QUOTA_TYPES.SECOND]: t('Per-second billing'),
    [QUOTA_TYPES.VIDEO]: t('Per-video billing'),
  }
}

/** Endpoint type options */
export const ENDPOINT_TYPES = {
  ALL: 'all',
  OPENAI: 'openai',
  OPENAI_RESPONSE: 'openai-response',
  ANTHROPIC: 'anthropic',
  GEMINI: 'gemini',
  JINA_RERANK: 'jina-rerank',
  IMAGE_GENERATION: 'image-generation',
  EMBEDDINGS: 'embeddings',
  OPENAI_VIDEO: 'openai-video',
} as const

export type EndpointTypeOption =
  (typeof ENDPOINT_TYPES)[keyof typeof ENDPOINT_TYPES]

/** Endpoint type labels */
export function getEndpointTypeLabels(
  t: TFunction
): Record<EndpointTypeOption, string> {
  return {
    [ENDPOINT_TYPES.ALL]: t('All Types'),
    [ENDPOINT_TYPES.OPENAI]: 'Chat',
    [ENDPOINT_TYPES.OPENAI_RESPONSE]: 'Response',
    [ENDPOINT_TYPES.ANTHROPIC]: 'Anthropic',
    [ENDPOINT_TYPES.GEMINI]: 'Gemini',
    [ENDPOINT_TYPES.JINA_RERANK]: 'Rerank',
    [ENDPOINT_TYPES.IMAGE_GENERATION]: t('Image'),
    [ENDPOINT_TYPES.EMBEDDINGS]: t('Embeddings'),
    [ENDPOINT_TYPES.OPENAI_VIDEO]: t('Video'),
  }
}

/** Filter section keys */
export const FILTER_SECTIONS = {
  PRICING_TYPE: 'pricingType',
  ENDPOINT_TYPE: 'endpointType',
  VENDOR: 'vendor',
  GROUP: 'group',
  TAG: 'tag',
} as const

/** Maximum number of tags to display in model row */
export const MAX_TAGS_DISPLAY = 5

/** Maximum number of filter items to display before showing "More..." */
export const MAX_FILTER_ITEMS = 5

/** Sidebar width */
export const SIDEBAR_WIDTH = 'w-64'

/** Excluded groups */
export const EXCLUDED_GROUPS = ['', 'auto']

/** Quota type values */
export const QUOTA_TYPE_VALUES = {
  TOKEN: 0,
  REQUEST: 1,
} as const

/** Token unit divisors */
export const TOKEN_UNIT_DIVISORS = {
  M: 1,
  K: 1000,
} as const

/** Default token unit for pricing display */
export const DEFAULT_TOKEN_UNIT: TokenUnit = 'M'

/** View mode options */
export const VIEW_MODES = {
  CARD: 'card',
  TABLE: 'table',
} as const

export type ViewMode = (typeof VIEW_MODES)[keyof typeof VIEW_MODES]

/** Default page size for pricing table */
export const DEFAULT_PRICING_PAGE_SIZE = 20
