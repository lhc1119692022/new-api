import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'

import { SettingsCard } from '../components/settings-card'
import { SettingsFormGrid } from '../components/settings-form-layout'
import { DraftNumberInput } from '../models/draft-number-input'
import type { MediaLimitValues } from './lib/media-limit-schema'

export function MediaLimitFields(props: {
  form: UseFormReturn<MediaLimitValues>
}) {
  const { t } = useTranslation()
  const fields = [
    {
      name: 'storage_limit_mb',
      label: t('Storage limit per user (MiB)'),
      min: 1,
      max: 1048576,
      step: 1,
    },
    {
      name: 'daily_download_limit_mb',
      label: t('Daily download limit per user (MiB)'),
      min: 1,
      max: 1048576,
      step: 1,
    },
    {
      name: 'storage_price_usd_per_gib_month',
      label: t('Storage price (USD/GiB-month)'),
      min: 0,
      max: 1000000,
      step: 'any',
    },
    {
      name: 'download_price_usd_per_gib',
      label: t('Download price (USD/GiB)'),
      min: 0,
      max: 1000000,
      step: 'any',
    },
  ] as const

  return (
    <SettingsCard
      title={t('Limits & pricing')}
      description={t(
        'Daily downloads reset at midnight (UTC+8). Use a private bucket so direct links cannot bypass limits.'
      )}
    >
      <Form {...props.form}>
        <SettingsFormGrid>
          {fields.map((item) => (
            <FormField
              key={item.name}
              control={props.form.control}
              name={item.name}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{item.label}</FormLabel>
                  <FormControl>
                    <DraftNumberInput
                      min={item.min}
                      max={item.max}
                      step={item.step}
                      value={field.value}
                      onValueChange={field.onChange}
                      onBlur={field.onBlur}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          ))}
        </SettingsFormGrid>
      </Form>
      <p className='text-muted-foreground mt-3 text-xs'>
        {t(
          'Prices are for estimates only. A month is 30 days. Set a price to 0 to leave it unconfigured.'
        )}
      </p>
    </SettingsCard>
  )
}
