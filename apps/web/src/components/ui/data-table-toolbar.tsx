'use client'

import * as React from 'react'
import { CalendarDays, Plus, Search, SlidersHorizontal, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { DateRange } from 'react-day-picker'
import type {
  DataTableColumn,
  DateRangeFilterValue,
} from '@/components/ui/data-table'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'

// Every table with a toolbar loads this file, but few filter by date.
const Calendar = React.lazy(() =>
  import('@/components/ui/calendar').then(
    (module) => ({ default: module.Calendar }),
    () => ({ default: CalendarUnavailable }),
  ),
)

function CalendarUnavailable() {
  return (
    <p role="alert" className="max-w-56 p-2 text-sm text-gray-a11">
      The calendar didn’t load. Reload the page to try again.
    </p>
  )
}

const focusOnMount = (element: HTMLElement | null) =>
  element?.focus({ preventScroll: true })

// The day takes focus from the element that held it during the download. React
// can show the calendar well after rendering it, so this looks at focus then.
function DateRangeCalendar(props: {
  selected: DateRange | undefined
  onSelect: (next: DateRange | undefined) => void
}) {
  React.useEffect(() => {
    const focused = document.activeElement
    if (focused?.matches('[data-slot=date-range-calendar]'))
      focused.querySelector<HTMLElement>('[data-day][tabindex="0"]')?.focus()
  }, [])
  return (
    <Calendar mode="range" defaultMonth={props.selected?.from} {...props} />
  )
}

// The row above a table: search on the left, one chip per filter, an
// overflow menu for filters that only matter sometimes, and the table's own
// actions pinned to the right. A filter holds either a set of option values
// or a date range; each chip reads "+ Label" until it has a value and then
// names what it holds.

export type DataTableFilterOption = {
  value: string
  label: string
  // A semantic dot beside the label (a `bg-*` class), for status-like options.
  dotClassName?: string
}

// The part of a TanStack column a filter reads and writes. TanStack types a
// column by its row, and a filter works with any.
type FilterColumn = Pick<
  DataTableColumn<any>,
  'getFilterValue' | 'setFilterValue'
>

type DataTableFilterBase = {
  id: string
  label: string
  icon?: LucideIcon
  // Secondary filters live under "More filters" until picked or non-empty.
  secondary?: boolean
  // Bind to a TanStack column, or control the value directly.
  column?: FilterColumn
}

// A checkbox list; the column's filter value is the selected option values
// (see `oneOfFilter` in data-table.tsx).
export type DataTableOptionsFilterDef = DataTableFilterBase & {
  kind?: 'options'
  options: Array<DataTableFilterOption>
  // Holds at most one option: picking a second replaces the first. For a
  // filter the server answers one value at a time (an index prefix, say).
  single?: boolean
  value?: Array<string>
  onChange?: (value: Array<string>) => void
}

// A calendar range; the column's filter value is inclusive epoch-ms bounds
// (see `dateRangeFilter` in data-table.tsx).
export type DataTableDateRangeFilterDef = DataTableFilterBase & {
  kind: 'dateRange'
  value?: DateRangeFilterValue
  onChange?: (value: DateRangeFilterValue | undefined) => void
}

export type DataTableFilterDef =
  DataTableOptionsFilterDef | DataTableDateRangeFilterDef

// Toolbar `search` bound to a TanStack column's string filter, for tables
// whose search narrows the rows already on the client.
export function columnSearch(
  column: FilterColumn | undefined,
  placeholder: string,
) {
  return {
    value: String(column?.getFilterValue() ?? ''),
    onChange: (value: string) =>
      column?.setFilterValue(value === '' ? undefined : value),
    placeholder,
  }
}

export function DataTableToolbar({
  search,
  filters = [],
  compactFilterCount,
  children,
  actions,
  className,
}: {
  search?: {
    value: string
    onChange: (value: string) => void
    placeholder?: string
    label?: string
  }
  children?: React.ReactNode
  // Requires an @container/events ancestor to collapse filters below 52rem.
  compactFilterCount?: number
  filters?: Array<DataTableFilterDef>
  actions?: React.ReactNode
  className?: string
}) {
  const [expanded, setExpanded] = React.useState(false)
  const [revealed, setRevealed] = React.useState<Set<string>>(() => new Set())
  const [openId, setOpenId] = React.useState<string | null>(null)

  const visible = filters.filter(
    (filter) =>
      !filter.secondary || revealed.has(filter.id) || hasFilterValue(filter),
  )
  const hidden = filters.filter((filter) => !visible.includes(filter))

  function reveal(id: string) {
    setRevealed((current) => new Set(current).add(id))
    setOpenId(id)
  }

  return (
    <div
      data-slot="data-table-toolbar"
      className={cn('flex flex-wrap items-center gap-2', className)}
    >
      {search ? (
        <InputGroup
          className={cn(
            'w-full sm:max-w-xs',
            compactFilterCount !== undefined && 'flex-1 min-w-28',
          )}
        >
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label={search.label ?? search.placeholder ?? 'Search'}
            placeholder={search.placeholder ?? 'Search'}
            value={search.value}
            onChange={(event) => search.onChange(event.target.value)}
          />
        </InputGroup>
      ) : null}

      {compactFilterCount !== undefined && (
        <Button
          variant="outline"
          type="button"
          className="@min-[52rem]/events:hidden"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <SlidersHorizontal data-icon="inline-start" />
          <span className="@max-[23rem]/events:sr-only">Filters</span>
          {compactFilterCount > 0 && <span>{compactFilterCount}</span>}
        </Button>
      )}
      <div
        className={cn(
          'contents',
          compactFilterCount !== undefined && [
            '@max-[52rem]/events:order-last @max-[52rem]/events:w-full @max-[52rem]/events:flex-wrap @max-[52rem]/events:gap-2',
            expanded
              ? '@max-[52rem]/events:flex'
              : '@max-[52rem]/events:hidden',
          ],
        )}
      >
        {children}
        {visible.map((filter) =>
          filter.kind === 'dateRange' ? (
            <DataTableDateRangeFilter
              key={filter.id}
              filter={filter}
              open={openId === filter.id}
              onOpenChange={(open) => setOpenId(open ? filter.id : null)}
            />
          ) : (
            <DataTableFilter
              key={filter.id}
              filter={filter}
              open={openId === filter.id}
              onOpenChange={(open) => setOpenId(open ? filter.id : null)}
            />
          ),
        )}

        {hidden.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline">
                <SlidersHorizontal data-icon="inline-start" />
                More filters
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {hidden.map((filter) => (
                <DropdownMenuItem
                  key={filter.id}
                  onSelect={() => reveal(filter.id)}
                >
                  {filter.icon ? <filter.icon /> : null}
                  {filter.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {actions ? (
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {actions}
        </div>
      ) : null}
    </div>
  )
}

function hasFilterValue(filter: DataTableFilterDef) {
  if (filter.kind === 'dateRange') {
    const range = readDateRange(filter)
    return range.from !== undefined || range.to !== undefined
  }
  return readFilterValue(filter).length > 0
}

function readFilterValue(filter: DataTableOptionsFilterDef): Array<string> {
  if (filter.column) {
    const value = filter.column.getFilterValue()
    return Array.isArray(value) ? (value as Array<string>) : []
  }
  return filter.value ?? []
}

function writeFilterValue(
  filter: DataTableOptionsFilterDef,
  value: Array<string>,
) {
  if (filter.column) {
    filter.column.setFilterValue(value.length > 0 ? value : undefined)
  }
  filter.onChange?.(value)
}

function readDateRange(
  filter: DataTableDateRangeFilterDef,
): DateRangeFilterValue {
  if (filter.column) {
    return (
      (filter.column.getFilterValue() as DateRangeFilterValue | undefined) ?? {}
    )
  }
  return filter.value ?? {}
}

function writeDateRange(
  filter: DataTableDateRangeFilterDef,
  value: DateRangeFilterValue | undefined,
) {
  const next =
    value && (value.from !== undefined || value.to !== undefined)
      ? value
      : undefined
  if (filter.column) {
    filter.column.setFilterValue(next)
  }
  filter.onChange?.(next)
}

// The chip itself: a trigger that names the filter and, once it holds a
// value, what it holds. The leading "+" turns into an "×" (a quarter turn,
// animated) that clears the filter; it is a sibling button laid over the
// icon so the chip stays one pill without nesting buttons.
function FilterChip({
  filter,
  summary,
  onClear,
  open,
  onOpenChange,
  contentClassName,
  children,
}: {
  filter: DataTableFilterDef
  summary: string | null
  onClear: () => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
  contentClassName?: string
  children: React.ReactNode
}) {
  const trigger = React.useRef<HTMLButtonElement>(null)
  const active = summary !== null
  const IdleIcon =
    filter.icon ?? (filter.kind === 'dateRange' ? CalendarDays : Plus)
  // A plus rotated a quarter turn is an ×, so the default icon animates into
  // the clear affordance; a bespoke icon has no such trick and swaps for X.
  const rotates = IdleIcon === Plus
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <div className="relative inline-flex max-w-full items-center">
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            ref={trigger}
            aria-label={
              active
                ? `${filter.label}: ${summary}`
                : `Filter by ${filter.label.toLowerCase()}`
            }
            className="max-w-full pl-1"
          >
            <span
              aria-hidden="true"
              className="flex size-5 shrink-0 items-center justify-center"
            >
              {rotates || !active ? (
                <IdleIcon
                  className={cn(
                    'size-3.5 transition-transform duration-(--motion-panel) ease-out',
                    active && 'rotate-45',
                  )}
                />
              ) : (
                <X className="size-3.5" />
              )}
            </span>
            {filter.label}
            {active ? ':' : null}
            {active ? (
              <span className="max-w-48 truncate font-normal text-iris-a11">
                {summary}
              </span>
            ) : null}
          </Button>
        </PopoverTrigger>
        {/* Center the 28px hit area on the 20px icon, leaving the label
            clickable. Restore focus before the clear button disappears. */}
        {active ? (
          <button
            type="button"
            aria-label={`Clear ${filter.label.toLowerCase()} filter`}
            onClick={() => {
              trigger.current?.focus()
              onClear()
            }}
            className="absolute top-1/2 left-0 size-7 -translate-y-1/2 rounded-(--radius-2) outline-none transition-colors duration-(--motion-panel) hover:bg-gray-a4 focus-visible:bg-gray-a4 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
          />
        ) : null}
      </div>
      <PopoverContent
        aria-label={`${filter.label} filter`}
        align="start"
        className={cn('gap-0 p-2', contentClassName)}
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}

// Leave space for the other filters when several options are selected.
function summarizeSelection(labels: Array<string>) {
  return labels.length === 1 ? labels[0] : labels.length + ' selected'
}

export function DataTableFilter({
  filter,
  open,
  onOpenChange,
}: {
  filter: DataTableOptionsFilterDef
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const selected = readFilterValue(filter)
  const selectedLabels = filter.options
    .filter((option) => selected.includes(option.value))
    .map((option) => option.label)

  function toggle(value: string, checked: boolean) {
    writeFilterValue(
      filter,
      checked
        ? filter.single
          ? [value]
          : [...selected, value]
        : selected.filter((current) => current !== value),
    )
  }

  return (
    <FilterChip
      filter={filter}
      summary={
        selectedLabels.length > 0 ? summarizeSelection(selectedLabels) : null
      }
      onClear={() => writeFilterValue(filter, [])}
      open={open}
      onOpenChange={onOpenChange}
      contentClassName="w-56"
    >
      <ul className="flex flex-col" aria-label={filter.label}>
        {filter.options.map((option) => {
          const id = `${filter.id}-${option.value}`
          const checked = selected.includes(option.value)
          return (
            <li key={option.value}>
              <label
                htmlFor={id}
                className="flex h-8 cursor-pointer items-center gap-2 rounded-(--radius-2) px-2 text-sm hover:bg-gray-a3"
              >
                <Checkbox
                  id={id}
                  checked={checked}
                  onCheckedChange={(next) =>
                    toggle(option.value, next === true)
                  }
                />
                {option.dotClassName ? (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      option.dotClassName,
                    )}
                  />
                ) : null}
                <span className="truncate">{option.label}</span>
              </label>
            </li>
          )
        })}
      </ul>
      {selected.length > 0 ? (
        <div className="mt-2 border-t border-gray-a6 pt-2">
          <Button
            type="button"
            variant="ghost"
            className="w-full justify-start"
            onClick={() => writeFilterValue(filter, [])}
          >
            Clear
          </Button>
        </div>
      ) : null}
    </FilterChip>
  )
}

const rangeDayFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
})
const rangeDayYearFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

// "Sep 21 – Oct 3, 2026", or "Sep 21, 2026" for a single day; open ends read
// "From …" / "Until …".
export function formatDateRangeSummary(range: DateRangeFilterValue) {
  const from = range.from === undefined ? null : new Date(range.from)
  const to = range.to === undefined ? null : new Date(range.to)
  if (from && to) {
    if (from.toDateString() === to.toDateString()) {
      return rangeDayYearFormatter.format(from)
    }
    const sameYear = from.getFullYear() === to.getFullYear()
    return `${(sameYear ? rangeDayFormatter : rangeDayYearFormatter).format(
      from,
    )} – ${rangeDayYearFormatter.format(to)}`
  }
  if (from) {
    return `From ${rangeDayYearFormatter.format(from)}`
  }
  if (to) {
    return `Until ${rangeDayYearFormatter.format(to)}`
  }
  return null
}

// The stored range is inclusive epoch ms, so a picked end day covers its
// whole day rather than stopping at midnight.
function endOfDay(date: Date) {
  const end = new Date(date)
  end.setHours(23, 59, 59, 999)
  return end.getTime()
}

function startOfDay(date: Date) {
  const start = new Date(date)
  start.setHours(0, 0, 0, 0)
  return start.getTime()
}

export function DataTableDateRangeFilter({
  filter,
  open,
  onOpenChange,
}: {
  filter: DataTableDateRangeFilterDef
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const range = readDateRange(filter)
  const selected: DateRange | undefined =
    range.from === undefined && range.to === undefined
      ? undefined
      : {
          from: range.from === undefined ? undefined : new Date(range.from),
          to: range.to === undefined ? undefined : new Date(range.to),
        }

  return (
    <FilterChip
      filter={filter}
      summary={formatDateRangeSummary(range)}
      onClear={() => writeDateRange(filter, undefined)}
      open={open}
      onOpenChange={onOpenChange}
      contentClassName="w-auto"
    >
      {/* Holds focus until the calendar arrives. Otherwise it would start on
          Clear and move away as the player presses it. */}
      <div
        ref={focusOnMount}
        data-slot="date-range-calendar"
        tabIndex={-1}
        className="outline-none"
      >
        <React.Suspense
          fallback={
            // The size of a five-week month.
            <div className="flex h-72 w-62 items-center justify-center">
              <Spinner />
            </div>
          }
        >
          <DateRangeCalendar
            selected={selected}
            onSelect={(next) =>
              writeDateRange(
                filter,
                next
                  ? {
                      from: next.from ? startOfDay(next.from) : undefined,
                      to: next.to ? endOfDay(next.to) : undefined,
                    }
                  : undefined,
              )
            }
          />
        </React.Suspense>
      </div>
      {selected ? (
        <div className="mt-2 border-t border-gray-a6 pt-2">
          <Button
            type="button"
            variant="ghost"
            className="w-full justify-start"
            onClick={() => writeDateRange(filter, undefined)}
          >
            Clear
          </Button>
        </div>
      ) : null}
    </FilterChip>
  )
}
