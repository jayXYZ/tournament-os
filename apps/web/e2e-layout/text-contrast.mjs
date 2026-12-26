import assert from 'node:assert/strict'
import { sample } from './sample.mjs'

export async function checkText(page, open) {
  const admin = '/admin/tournaments/LOCAL'
  const player = '/tournaments/LOCAL'
  const button = (name) => page.getByRole('button', { name, exact: true })
  const alert = (hasText) => page.getByRole('alert').filter({ hasText })
  const failures = []
  async function measure(
    label,
    target,
    {
      placeholder = false,
      disabled = false,
      large = false,
      control = target,
    } = {},
  ) {
    await target.waitFor()
    await target.scrollIntoViewIfNeeded()
    await target.evaluate(async (el) => {
      await Promise.allSettled(
        document
          .getAnimations()
          .filter(
            (a) =>
              a.effect?.target?.contains(el) &&
              a.effect.getComputedTiming().endTime < Infinity,
          )
          .map((a) => a.finished),
      )
    })
    if (placeholder)
      assert(
        await target.evaluate(
          (el) =>
            el.matches(':placeholder-shown') &&
            getComputedStyle(el, '::placeholder').opacity === '1',
        ),
      )
    assert.equal(await control.isDisabled(), disabled, label)
    if (large)
      assert(
        await target.evaluate(
          (el) => parseFloat(getComputedStyle(el).fontSize) >= 24,
        ),
      )
    const result = await target.evaluate(
      sample,
      placeholder ? '::placeholder' : undefined,
    )
    assert(Number.isFinite(result.ratio), label)
    console.log(
      'Contrast',
      label,
      result.ratio.toFixed(2),
      disabled ? 'disabled' : large ? 'large' : 'normal',
      JSON.stringify(result.layers),
    )
    if (!disabled && result.ratio < (large ? 3 : 4.5)) failures.push(label)
  }

  await open(player + '/decklist?contrast', 'Submit decklist')
  await button('Paste list').click()
  await page
    .getByRole('textbox', { name: 'Paste list' })
    .fill('59 Island\n1 Badgermole Cub (TLA) 167')
  await button('Replace draft').click()
  await button('Submit decklist').click()
  await measure(
    'Submission refusal',
    alert(/Submission blocked\..*Your draft is still here\./),
  )

  await open(admin + '/registrations?roster&contrast', 'Waitlist ticket 9')
  await button('Import CSV').click()
  async function preview(buffer) {
    await page
      .getByLabel('Entrant CSV')
      .setInputFiles({ name: 'entrants.csv', mimeType: 'text/csv', buffer })
    await button('Preview CSV').click()
  }
  await preview(Buffer.alloc(65537))
  await measure('Import alert', alert('Split the CSV'))
  await preview(Buffer.from('name,email\nCasey,invalid'))
  await measure('Import instruction', page.getByText(/Fix all errors/))
  await measure('Import row', page.getByText('Error', { exact: true }))
  assert(
    await page.getByRole('button', { name: /Confirm import/ }).isDisabled(),
  )

  await open(admin + '/pairings?unpaired&contrast', 'Pair player')
  await button('Change table').click()
  await page.getByLabel('Current table').fill('0')
  await measure('Change table', alert('Enter whole numbers'))

  await page.keyboard.press('Escape')
  await button('Pair player').first().click()
  await measure(
    'Opponent',
    page
      .getByRole('combobox', { name: 'Opponent' })
      .locator('[data-slot=select-value]'),
  )
  await button('Pair players').click()
  await measure(
    'Pairing conflict',
    page
      .getByRole('dialog')
      .getByRole('alert')
      .filter({ hasText: 'Table unavailable' }),
  )
  await page.keyboard.press('Escape')
  await measure('Fixed-table notice', alert('Last pairing attempt failed'))

  await open(admin + '/registrations?contrast', 'Casey Player')
  await button('Manage Casey Player').click()
  await page.getByRole('menuitem', { name: 'Set fixed table' }).click()
  await page.getByLabel('Table number').fill('7')
  await button('Save fixed table').click()
  await measure('Fixed table', alert('Table unavailable'))

  await open(admin + '/settings?contrast', 'Phase settings')
  await page.getByLabel('Starting table', { exact: true }).fill('0')
  await measure('Starting table', alert('Enter a whole number'))
  await button('Add Swiss phase').click()
  async function choose(name, value) {
    await page.getByRole('combobox', { name, exact: true }).click()
    await page.getByRole('option', { name: value }).click()
  }
  await choose('Phase 2 pairing system', 'Single elimination')
  await choose('Cut after this phase', 'Points or more')
  await measure('Playoff warning', page.getByText(/A points bar makes/))

  for (const [path, label] of [
    [player, 'Avery Player'],
    [player + '/play', 'Report result'],
    [admin + '/timer', 'Time in round'],
  ]) {
    await open(path + '?timer=overtime', label)
    await measure(
      path,
      page.locator('span:visible').filter({ hasText: /^\+\d+:\d\d$/ }),
    )
    if (path === admin + '/timer')
      await measure(
        'Large timer',
        page.locator('p[aria-live=off]').filter({ hasText: /^\+/ }),
        { large: true },
      )
  }

  await open('/fields', 'Format controls')
  const field = (name) => page.getByRole('combobox', { name, exact: true })
  const select = field('Format')
  const value = select.locator('[data-slot=select-value]')
  assert.equal(await value.innerText(), 'Pick a format')
  await measure('Select placeholder', value, { control: select })
  const disabledSelect = field('Disabled select')
  const disabledValue = disabledSelect.locator('[data-slot=select-value]')
  assert.equal(await disabledValue.innerText(), 'Pick a format')
  await measure('Disabled select', disabledValue, {
    control: disabledSelect,
    disabled: true,
  })
  await select.click()
  await page.getByRole('option', { name: 'Modern' }).click()
  assert.equal(await value.innerText(), 'Modern')
  await measure('Selected value', value, { control: select })
  const input = field('Active')
  await measure('With chips', input, { placeholder: true })
  assert(await field('Read only').evaluate((el) => el.readOnly))
  await measure('Read-only chips', field('Read only'), { placeholder: true })
  await measure('Disabled chips', field('Disabled'), {
    placeholder: true,
    disabled: true,
  })
  const group = page
    .locator('[data-slot=combobox-chips]')
    .filter({ has: input })
  const chip = group.locator('[data-slot=combobox-chip]')
  await measure('Chip', chip)
  await chip.getByRole('button').click()
  await chip.waitFor({ state: 'detached' })
  await measure('Empty chips', input, { placeholder: true })
  await input.fill('Swiss')
  assert.equal(await input.inputValue(), 'Swiss')
  await measure('Chip input', input)
  assert.deepEqual(failures, [])
}
