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
import type { ParsedTier, TierCondition } from './billing-expr'

const OP_DISPLAY: Record<TierCondition['op'], string> = {
  '<': '<',
  '<=': '≤',
  '>': '>',
  '>=': '≥',
}

const OP_INVERTED: Record<TierCondition['op'], string> = {
  '<': '≥',
  '<=': '>',
  '>': '≤',
  '>=': '<',
}

function formatCompactThreshold(value: number): string {
  if (value >= 1_000_000) {
    return `${Number((value / 1_000_000).toFixed(2))}M`
  }
  if (value >= 1_000) {
    return `${Number((value / 1_000).toFixed(2))}K`
  }
  return String(value)
}

export function formatTierDisplayLabel(
  tier: ParsedTier,
  allTiers: readonly ParsedTier[],
  t: (key: string) => string,
  options?: { compact?: boolean }
): string {
  if (tier.conditions.length === 1) {
    const cond = tier.conditions[0]
    if ((cond.var === 'len' || cond.var === 'p') && cond.value > 0) {
      return `${OP_DISPLAY[cond.op]} ${formatCompactThreshold(cond.value)}`
    }
  }

  if (tier.conditions.length === 0 && !tier.conditionText) {
    let tierIndex = allTiers.indexOf(tier)
    if (tierIndex < 0) {
      tierIndex = allTiers.findIndex((item) => item.label === tier.label)
    }
    if (tierIndex > 0) {
      const prev = allTiers[tierIndex - 1]
      if (prev.conditions.length === 1) {
        const prevCond = prev.conditions[0]
        if (
          (prevCond.var === 'len' || prevCond.var === 'p') &&
          prevCond.value > 0
        ) {
          return `${OP_INVERTED[prevCond.op]} ${formatCompactThreshold(prevCond.value)}`
        }
      }
    }
  }

  const raw = tier.label.trim()
  const lower = raw.toLowerCase()

  const zeroToThresholdMatch = /^0_(\d+(?:\.\d+)?)([km])$/i.exec(raw)
  if (zeroToThresholdMatch) {
    return `≤ ${zeroToThresholdMatch[1]}${zeroToThresholdMatch[2].toUpperCase()}`
  }

  const thresholdPlusMatch = /^(\d+(?:\.\d+)?)([km])_plus$/i.exec(raw)
  if (thresholdPlusMatch) {
    return `> ${thresholdPlusMatch[1]}${thresholdPlusMatch[2].toUpperCase()}`
  }

  switch (lower) {
    case 'peak':
      return options?.compact ? t('Peak tier short') : t('Peak hours')
    case 'off_peak':
    case 'off-peak':
    case 'offpeak':
      return options?.compact ? t('Off-peak tier short') : t('Off-peak hours')
    case 'standard':
    case 'base':
    case 'std':
      return t('Standard')
    case 'default':
      return t('Default')
    case 'long_context':
    case 'long-context':
      return t('Long context')
    case 'thinking':
      return t('Thinking mode')
    case 'audio_only':
      return t('Audio only')
    case 'video_ref':
      return t('With reference video')
    case 'video_dub':
      return t('Video dubbing')
    case 'hd':
      return t('HD')
    case 'std_enhance':
      return t('Standard · Enhanced')
    case 'hd_enhance':
      return t('HD · Enhanced')
    default:
      break
  }

  const resolutionKMatch = /^(\d+)k$/i.exec(raw)
  if (resolutionKMatch) {
    return `${resolutionKMatch[1]}K`
  }

  return raw || t('Default')
}
