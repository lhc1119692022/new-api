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
import { ArrowUp01Icon, Globe02Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  INTERFACE_LANGUAGE_OPTIONS,
  normalizeInterfaceLanguage,
  toIntlLocale,
} from '@/i18n/languages'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

export function LanguageSwitcher() {
  const { i18n, t } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  const currentLanguage = normalizeInterfaceLanguage(i18n.language)
  const currentLabel = INTERFACE_LANGUAGE_OPTIONS.find(
    (lang) => lang.code === currentLanguage
  )?.label
  const handleChangeLanguage = useCallback(
    async (code: string) => {
      await i18n.changeLanguage(code)
      if (user) {
        try {
          await api.put('/api/user/self', { language: code })
        } catch {
          // Best-effort persistence; don't block the UI on failure
        }
      }
    },
    [i18n, user]
  )

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        render={
          <Button
            variant='ghost'
            className='el-btn el-btn-md el-btn-white min-w-30'
          />
        }
      >
        <span className='sr-only'>{t('Change language')}</span>
        <HugeiconsIcon
          icon={Globe02Icon}
          data-icon='inline-start'
          aria-hidden='true'
        />
        <span lang={toIntlLocale(currentLanguage)}>{currentLabel}</span>
        <HugeiconsIcon
          icon={ArrowUp01Icon}
          data-icon='inline-end'
          aria-hidden='true'
          className='group-aria-expanded/button:rotate-180 motion-safe:transition-transform'
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align='end'
        side='top'
        sideOffset={6}
        aria-label={t('Change language')}
        className='min-w-36 rounded-xl'
      >
        <DropdownMenuRadioGroup
          value={currentLanguage}
          onValueChange={handleChangeLanguage}
        >
          {INTERFACE_LANGUAGE_OPTIONS.map((lang) => (
            <DropdownMenuRadioItem
              key={lang.code}
              value={lang.code}
              lang={toIntlLocale(lang.code)}
              closeOnClick
              className='min-h-9 cursor-pointer rounded-lg pl-2.5'
            >
              {lang.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
