import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'

import { Button } from '../button'
import { Input } from '../input'
import { InputGroup, InputGroupInput } from '../input-group'
import { Tabs, TabsList, TabsTrigger } from '../tabs'
import { Textarea } from '../textarea'

test('standalone form fields keep the card surface when a form or portal changes their surrounding layout', () => {
  render(
    <>
      <Input data-slot='form-control' aria-label='Name' aria-invalid />
      <Textarea aria-label='Notes' />
      <Button variant='outline'>Action</Button>
    </>
  )
  for (const field of screen.getAllByRole('textbox')) {
    expect(field).toHaveClass('bg-card', 'border-input')
  }
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveAttribute(
    'aria-invalid',
    'true'
  )
  expect(screen.getByRole('button', { name: 'Action' })).toHaveClass('bg-card')
})

test('horizontal tab labels wider than their workspace stay reachable inside the tab strip', () => {
  render(
    <Tabs defaultValue='first'>
      <TabsList>
        <TabsTrigger value='first'>Cases requiring manual review</TabsTrigger>
        <TabsTrigger value='next'>Recent events</TabsTrigger>
      </TabsList>
    </Tabs>
  )
  expect(screen.getByRole('tablist')).toHaveClass(
    'max-w-full',
    'overflow-x-auto'
  )
  expect(screen.getByRole('tab', { selected: true })).toHaveTextContent(
    'Cases requiring manual review'
  )
})

test('a grouped field draws only one surface and leaves the nested editor transparent', () => {
  render(
    <InputGroup aria-label='Search'>
      <InputGroupInput aria-label='Query' />
    </InputGroup>
  )
  expect(screen.getByRole('group', { name: 'Search' })).toHaveClass('bg-card')
  const input = screen.getByRole('textbox', { name: 'Query' })
  expect(input).toHaveClass('bg-transparent', 'border-0')
  expect(input).not.toHaveClass('bg-card')
})
