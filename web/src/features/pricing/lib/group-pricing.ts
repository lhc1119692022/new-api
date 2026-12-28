import { withGroupContract } from '@/lib/model-contract'

import type { PricingModel } from '../types'
import { compileBillingExpression } from './billing-expression/parser'
import { withBasePricing, withPluginPricing } from './plugin-pricing'

export const GROUP_BILLING_EXPR_KEY = 'billing_setting.group_billing_expr'

export function isValidBillingGroupName(group: string): boolean {
  const trimmed = group.trim()
  if (!trimmed || trimmed !== group) return false
  if (trimmed === 'auto' || trimmed === 'all') return false
  return !trimmed.includes('::')
}

export function groupBillingExprKey(group: string, model: string): string {
  return `${group}::${model}`
}

export function splitGroupBillingExprKey(key: string): [string, string] | null {
  const separator = key.indexOf('::')
  if (separator < 1) return null
  const group = key.slice(0, separator)
  const model = key.slice(separator + 2)
  if (!isValidBillingGroupName(group) || !model.trim()) return null
  return [group, model]
}

export function groupExpressionsEqual(
  left: Record<string, string> = {},
  right: Record<string, string> = {}
): boolean {
  const keys = Object.keys(left)
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && left[key] === right[key])
  )
}

export function getGroupBillingExpr(
  model: Pick<PricingModel, 'group_billing_exprs'> | null | undefined,
  group: string | undefined
): string | undefined {
  if (!model?.group_billing_exprs || !group) return undefined
  const expr = model.group_billing_exprs[group]
  return typeof expr === 'string' && expr.trim() ? expr : undefined
}

export function hasGroupBillingOverrides(
  model: Pick<PricingModel, 'group_billing_exprs'> | null | undefined,
  groups?: readonly string[]
): boolean {
  const map = model?.group_billing_exprs
  if (!map) return false
  if (groups) {
    return groups.some((group) => Boolean(map[group]?.trim()))
  }
  return Object.values(map).some((expr) => Boolean(expr?.trim()))
}

export function withGroupPricing(
  model: PricingModel,
  group: string | undefined
): PricingModel {
  model = withGroupContract(model, group)
  const expr = getGroupBillingExpr(model, group)
  // 只汇总本组能执行的任务线路，不能把其他组的价格当成本组起价。
  const variants = model.billing_plugin_variants
  if (group && variants?.length) {
    const matching = variants.filter(
      ({ enable_groups }) =>
        !enable_groups ||
        enable_groups.includes(group) ||
        enable_groups.includes('all')
    )
    if (matching.length === 1) {
      model = withPluginPricing(model, matching[0])
      if (matching[0].billing_expr_overridden) return model
    } else if (!matching.length && model.ordinary_pricing) {
      model = withBasePricing(model)
    } else if (!matching.length && !expr) {
      return {
        ...model,
        billing_plugin_variants: undefined,
        billing_expr: undefined,
        price_unconfigured: true,
      }
    } else if (
      expr &&
      matching.some((variant) => variant.billing_expr_overridden)
    ) {
      // 未唯一确定执行插件时只汇总实际可用的分组价和显式插件价。
      return {
        ...model,
        billing_plugin_variants: matching.map((variant) =>
          variant.billing_expr_overridden
            ? variant
            : { ...variant, billing_mode: 'tiered_expr', billing_expr: expr }
        ),
      }
    } else if (matching.length !== variants.length) {
      model = { ...model, billing_plugin_variants: matching }
    }
  }
  if (!expr) return model
  // 分组价替换表达式，只有读取任务用量的表达式仍需插件定义的单位。
  const compiled = compileBillingExpression(expr)
  const usesFacts = compiled.status === 'ready' && compiled.functions.has('u')
  return {
    ...model,
    quota_type: 0,
    price_unconfigured: false,
    billing_mode: 'tiered_expr',
    billing_expr: expr,
    billing_usage_schema: usesFacts ? model.billing_usage_schema : undefined,
    billing_usage_examples: usesFacts
      ? model.billing_usage_examples
      : undefined,
    billing_plugin_variants: undefined,
    ordinary_pricing: undefined,
  }
}
