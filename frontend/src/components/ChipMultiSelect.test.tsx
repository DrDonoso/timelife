import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { TEST_CATEGORIES, mockSignedIn, renderWithProviders } from '../utils/test-utils'
import { ChipMultiSelect } from './ChipMultiSelect'

const OPTIONS = TEST_CATEGORIES.map((category) => ({
  id: category.id,
  label: category.name_es,
  color: category.color,
  icon: category.icon,
}))

interface HarnessProps {
  ordered?: boolean
  featured?: number[]
  initial?: number[]
  onChange?: (value: number[]) => void
}

function Harness({ ordered, featured, initial = [], onChange }: HarnessProps) {
  const [value, setValue] = useState<number[]>(initial)
  return (
    <ChipMultiSelect
      label="Categorías"
      ordered={ordered}
      featured={featured && { ids: featured, allLabel: 'Ver todas', fewerLabel: 'Ver menos' }}
      options={OPTIONS}
      value={value}
      onChange={(next) => {
        onChange?.(next)
        setValue(next)
      }}
    />
  )
}

function selectedOrder() {
  const list = screen.getByRole('list', { name: 'Seleccionados' })
  return within(list)
    .queryAllByRole('listitem')
    .map((item) => item.textContent?.replace(/^\d+/, '').replace('Principal', '').trim())
}

/** Names of the chips (the buttons of the ranking, whose names start with «Mover», left out). */
function chips() {
  return within(screen.getByRole('group', { name: 'Categorías' }))
    .getAllByRole('button')
    .map((button) => button.textContent)
    .filter(Boolean)
}

describe('ChipMultiSelect (ordered)', () => {
  it('ranks the chosen options (first = primary) once there are two, without moving the chips', async () => {
    mockSignedIn()
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderWithProviders(<Harness ordered onChange={onChange} />)
    const sleep = await screen.findByRole('button', { name: 'Sueño' })

    await user.click(sleep)
    expect(onChange).toHaveBeenLastCalledWith([2])
    expect(sleep).toHaveAttribute('aria-pressed', 'true')
    // There is nothing to order yet.
    expect(screen.queryByRole('list', { name: 'Seleccionados' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Lenguaje y comunicación' }))
    expect(onChange).toHaveBeenLastCalledWith([2, 1])
    expect(selectedOrder()).toEqual(['Sueño', 'Lenguaje y comunicación'])
    expect(screen.getByText('Principal')).toBeInTheDocument()
    expect(chips()).toEqual(['Lenguaje y comunicación', 'Sueño', 'Alimentación'])

    await user.click(sleep)
    expect(onChange).toHaveBeenLastCalledWith([1])
    expect(sleep).toHaveFocus()
    expect(screen.queryByRole('list', { name: 'Seleccionados' })).not.toBeInTheDocument()
  })

  it('reorders the chosen options', async () => {
    mockSignedIn()
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderWithProviders(<Harness ordered initial={[2, 1, 3]} onChange={onChange} />)

    expect(await screen.findByRole('button', { name: 'Mover Sueño antes' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Mover Alimentación después' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Mover Lenguaje y comunicación antes' }))
    expect(onChange).toHaveBeenLastCalledWith([1, 2, 3])
    expect(selectedOrder()).toEqual(['Lenguaje y comunicación', 'Sueño', 'Alimentación'])
    // Focus follows the moved item (its "earlier" button is now disabled, so "later" gets it).
    expect(screen.getByRole('button', { name: 'Mover Lenguaje y comunicación después' })).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Mover Sueño después' }))
    expect(onChange).toHaveBeenLastCalledWith([1, 3, 2])
  })
})

describe('ChipMultiSelect (featured)', () => {
  it('starts with the featured options and brings the rest on demand', async () => {
    mockSignedIn()
    const user = userEvent.setup()
    renderWithProviders(<Harness featured={[3]} />)
    const all = await screen.findByRole('button', { name: 'Ver todas' })
    expect(chips()).toEqual(['Alimentación', 'Ver todas'])
    expect(all).toHaveAttribute('aria-expanded', 'false')

    await user.click(all)
    expect(chips()).toEqual(['Alimentación', 'Lenguaje y comunicación', 'Sueño', 'Ver menos'])
    // The keyboard goes on from the first new chip, not from the button after them all.
    expect(screen.getByRole('button', { name: 'Lenguaje y comunicación' })).toHaveFocus()

    // A chosen option stays in sight with the featured ones, even if it is unchosen again.
    await user.click(screen.getByRole('button', { name: 'Sueño' }))
    await user.click(screen.getByRole('button', { name: 'Ver menos' }))
    expect(chips()).toEqual(['Alimentación', 'Sueño', 'Ver todas'])
    await user.click(screen.getByRole('button', { name: 'Sueño' }))
    expect(chips()).toEqual(['Alimentación', 'Sueño', 'Ver todas'])
  })

  it('shows everything when a single option would be left out', async () => {
    mockSignedIn()
    renderWithProviders(<Harness featured={[3, 1]} />)
    await screen.findByRole('button', { name: 'Alimentación' })
    expect(chips()).toEqual(['Alimentación', 'Lenguaje y comunicación', 'Sueño'])
  })
})

describe('ChipMultiSelect (unordered)', () => {
  it('toggles options in place', async () => {
    mockSignedIn()
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderWithProviders(<Harness onChange={onChange} />)
    const sleep = await screen.findByRole('button', { name: 'Sueño' })
    expect(sleep).toHaveAttribute('aria-pressed', 'false')
    await user.click(sleep)
    expect(onChange).toHaveBeenLastCalledWith([2])
    expect(sleep).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'Alimentación' }))
    expect(onChange).toHaveBeenLastCalledWith([2, 3])
    await user.click(sleep)
    expect(onChange).toHaveBeenLastCalledWith([3])
  })
})
