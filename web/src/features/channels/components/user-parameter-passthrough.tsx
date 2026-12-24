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
import { useId } from 'react'
import { useWatch, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import {
  SettingsSwitchContent,
  SettingsSwitchRow,
} from '@/features/system-settings/components/settings-form-layout'

import type { ChannelFormValues, UserParameterField } from '../lib/channel-form'

type UserParameterPassthroughProps = {
  form: UseFormReturn<ChannelFormValues>
  fields: UserParameterField[]
  disabled: boolean
  inline?: boolean
  className?: string
}

export function UserParameterPassthrough(props: UserParameterPassthroughProps) {
  const { t } = useTranslation()
  const id = useId()
  const values = useWatch({ control: props.form.control, name: props.fields })
  const raw = useWatch({
    control: props.form.control,
    name: 'pass_through_body_enabled',
  })
  const checked = values.every(Boolean)
  const mixed = !checked && values.some(Boolean)
  const label = t('User parameter passthrough')
  const description = raw
    ? t(
        'Raw body passthrough bypasses field controls. Turn it off to apply these settings.'
      )
    : t(
        'Allow supported client parameters while keeping model mapping, format conversion and parameter overrides. Privacy settings stay separate.'
      )
  const control = (
    <Checkbox
      id={id}
      checked={checked}
      indeterminate={mixed}
      aria-describedby={`${id}-description`}
      disabled={props.disabled}
      onCheckedChange={(value) => {
        for (const field of props.fields) {
          props.form.setValue(field, value, { shouldDirty: true })
        }
      }}
    />
  )
  const title = (
    <Label
      htmlFor={id}
      className={props.inline ? 'cursor-pointer text-xs' : 'text-sm'}
    >
      {label}
      {mixed && (
        <span aria-hidden='true' className='text-muted-foreground text-xs'>
          {t('Partially enabled')}
        </span>
      )}
    </Label>
  )

  if (props.inline) {
    return (
      <div
        title={description}
        className='border-border/60 bg-muted/30 flex items-center gap-2 rounded-md border px-2.5 py-1.5'
      >
        {control}
        {title}
        <span className='sr-only' id={`${id}-description`}>
          {description}
        </span>
      </div>
    )
  }

  return (
    <SettingsSwitchRow className={props.className}>
      <SettingsSwitchContent>
        {title}
        <p
          id={`${id}-description`}
          className='text-muted-foreground text-xs wrap-anywhere'
        >
          {description}
        </p>
      </SettingsSwitchContent>
      {control}
    </SettingsSwitchRow>
  )
}
