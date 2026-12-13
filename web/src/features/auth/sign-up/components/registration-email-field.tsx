import { useId, useState, type ReactElement } from 'react'
import { useFormContext } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { z } from 'zod'

import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import {
  QQ_MAIL_SUFFIX,
  type registerFormSchema,
} from '@/features/auth/constants'

export function RegistrationEmailField(props: {
  onAddressChange: () => void
}): ReactElement {
  const { t } = useTranslation()
  const form = useFormContext<z.input<typeof registerFormSchema>>()
  const suffixId = useId()
  const [typedSuffix, setTypedSuffix] = useState('')

  function updateAddress(raw: string): void {
    const value = raw.trim()
    const separator = value.indexOf('@')
    const suffix = separator < 0 ? '' : value.slice(separator).toLowerCase()
    if (!QQ_MAIL_SUFFIX.startsWith(suffix)) {
      form.setValue('email', '', { shouldDirty: true })
      form.setError('email', {
        type: 'domain',
        message: 'Only QQ email is supported',
      })
      props.onAddressChange()
      return
    }

    setTypedSuffix(suffix === QQ_MAIL_SUFFIX ? '' : suffix)
    const prefix = separator < 0 ? value : value.slice(0, separator)
    if (prefix !== form.getValues('email')) props.onAddressChange()
    form.setValue('email', prefix, { shouldDirty: true, shouldValidate: true })
  }

  return (
    <FormField
      control={form.control}
      name='email'
      render={({ field }) => (
        <FormItem>
          <FormLabel>{t('Email')}</FormLabel>
          <InputGroup className='auth-qq-email' dir='ltr'>
            <FormControl describedBy={suffixId}>
              <InputGroupInput
                {...field}
                value={field.value + typedSuffix}
                size={Math.max(1, field.value.length + typedSuffix.length)}
                autoComplete='off'
                autoCapitalize='none'
                autoCorrect='off'
                spellCheck={false}
                onChange={(event) => updateAddress(event.target.value)}
                onBlur={() => {
                  setTypedSuffix('')
                  field.onBlur()
                }}
              />
            </FormControl>
            <InputGroupAddon
              id={suffixId}
              align='inline-end'
              className='h-full flex-auto justify-start pr-4 font-normal'
            >
              {QQ_MAIL_SUFFIX.slice(typedSuffix.length)}
            </InputGroupAddon>
          </InputGroup>
          <FormMessage role='status' />
        </FormItem>
      )}
    />
  )
}
