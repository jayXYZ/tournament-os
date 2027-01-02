'use client'

import * as React from 'react'
import {
  columnFilteringFeature,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  expandRows,
  filterFn_includesString,
  filterFn_weakEquals,
  flexRender,
  functionalUpdate,
  memo,
  rowExpandingFeature,
  rowPaginationFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  tableFeatures,
  useTable,
} from '@tanstack/react-table'
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'
import type {
  Column,
  ColumnDef,
  ColumnFiltersState,
  ExpandedStateList,
  FilterFn,
  OnChangeFn,
  PaginationState,
  ReactTable,
  Row,
  RowData,
  RowModel,
  SortingState,
  Table as TanstackTable,
} from '@tanstack/react-table'

import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { focusRegion } from '@/lib/restore-dialog-focus'
import { cn } from '@/lib/utils'

const DEFAULT_PAGE_SIZE_OPTIONS = [10, 25, 50, 100]

// Expanded row model for a table whose `expanded` state holds the *toggled*
// row ids (see DataTable). TanStack's own `createExpandedRowModel()` hands
// back the tree unexpanded whenever that record is empty, which here means
// nothing was toggled, so this one walks it for a table without pages and lets
// `getIsRowExpanded` decide parent by parent.
function createOpenRowModel<TData extends RowData>() {
  return (
    table: TanstackTable<ExpandingFeatures, TData>,
  ): (() => RowModel<ExpandingFeatures, TData>) =>
    memo({
      memoDeps: () => [
        table.getPreExpandedRowModel(),
        table.atoms.expanded.get(),
      ],
      // A paged table's rows are expanded once its page is cut, so children
      // stay on their parent's.
      fn: (rowModel) =>
        table.options.manualPagination ? expandRows(rowModel) : rowModel,
    })
}
type ExpandingFeatures = {
  rowExpandingFeature: typeof rowExpandingFeature
  rowPaginationFeature: typeof rowPaginationFeature
}

// What every DataTable can do. TanStack only bundles, types and runs the
// features listed here, and a column that names no filter or sort function
// resolves one from its values, but only among those registered: text search,
// its fallback for a table with no rows, and the text sort. Numbers use the
// built-in basic sort. Register another before adding a column that needs it
// (dates, say), or it is left unfiltered or sorted as basic, with a warning
// only in development.
const dataTableFeatures = tableFeatures({
  columnFilteringFeature,
  rowSortingFeature,
  rowExpandingFeature,
  rowPaginationFeature,
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  expandedRowModel: createOpenRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  filterFns: {
    includesString: filterFn_includesString,
    weakEquals: filterFn_weakEquals,
  },
  // TanStack picks `text` or `alphanumeric` by looking for digits in the first
  // ten rows alone. Both names sort numbers naturally here (Player 2 before
  // Player 10), so the order never depends on who is listed first. Text
  // without digits sorts the same either way.
  sortFns: { alphanumeric: sortFn_alphanumeric, text: sortFn_alphanumeric },
})

// TanStack's types for a DataTable, with its features filled in.
type DataTableFeatures = typeof dataTableFeatures
export type DataTableColumnDef<TData extends RowData> = ColumnDef<
  DataTableFeatures,
  TData
>
export type DataTableColumn<TData extends RowData, TValue = unknown> = Column<
  DataTableFeatures,
  TData,
  TValue
>
export type DataTableRow<TData extends RowData> = Row<DataTableFeatures, TData>
export type DataTableInstance<TData extends RowData> = ReactTable<
  DataTableFeatures,
  TData
>
type DataTableFilterFn = FilterFn<DataTableFeatures, any>

// Column filter for a DataTableFilter chip: the filter value is the set of
// option values the organizer picked, and a row passes when its cell value
// is one of them. An empty or missing set passes every row.
export const oneOfFilter: DataTableFilterFn = (row, columnId, filterValue) => {
  if (!Array.isArray(filterValue) || filterValue.length === 0) {
    return true
  }
  return filterValue.includes(row.getValue(columnId))
}

// Inclusive epoch-ms bounds for a DataTableDateRangeFilter chip. Either end
// may be open; `to` is the last instant of its day, so a same-day range
// still matches events that afternoon.
export type DateRangeFilterValue = { from?: number; to?: number }

// Column filter for a date range chip: the cell value is an epoch-ms
// timestamp, and a row passes when it falls inside the picked range.
export const dateRangeFilter: DataTableFilterFn = (
  row,
  columnId,
  filterValue,
) => {
  const range = filterValue as DateRangeFilterValue | undefined
  if (!range || (range.from === undefined && range.to === undefined)) {
    return true
  }
  const value = row.getValue<number>(columnId)
  if (range.from !== undefined && value < range.from) {
    return false
  }
  if (range.to !== undefined && value > range.to) {
    return false
  }
  return true
}

// Columns may align their header and cells (e.g. `text-right`) by setting
// `meta: { className }` on the column definition.
type DataTableColumnMeta = { className?: string }

function columnClassName(meta: unknown): string | undefined {
  return (meta as DataTableColumnMeta | undefined)?.className
}

interface DataTableProps<TData extends RowData> {
  columns: Array<DataTableColumnDef<TData>>
  data: Array<TData>
  className?: string
  size?: React.ComponentProps<typeof Table>['size']
  // Server-paged lists use one Load more control for the whole list.
  manualPagination?: boolean
  pageSize?: number
  pageSizeOptions?: Array<number>
  // For long pages read in order: turning one goes back up to its first row.
  pagesStartAtTop?: boolean
  noResultsLabel?: React.ReactNode
  onRowClick?: (row: TData) => void
  toolbar?: (table: DataTableInstance<TData>) => React.ReactNode
  // Controlled column filters, for callers that keep them somewhere durable
  // such as the route's search params. Pass both or neither.
  columnFilters?: ColumnFiltersState
  onColumnFiltersChange?: OnChangeFn<ColumnFiltersState>
  // Stable row identity; defaults to the row index, which reshuffles the
  // expanded/selected state whenever data reorders.
  getRowId?: (row: TData) => string
  // Nested rows: a parent's children render indented beneath it and can be
  // collapsed with `row.getToggleExpandedHandler()`. A parent starts expanded
  // unless `startsCollapsed`, and a search that matches a child keeps its
  // parent visible.
  getSubRows?: (row: TData) => Array<TData> | undefined
  startsCollapsed?: (row: TData) => boolean
  rowClassName?: (row: DataTableRow<TData>) => string | undefined
}

export function DataTable<TData extends RowData>({
  columns,
  data,
  className,
  size,
  manualPagination = false,
  pageSize = 25,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  pagesStartAtTop = false,
  noResultsLabel = 'No results.',
  onRowClick,
  toolbar,
  columnFilters: controlledColumnFilters,
  onColumnFiltersChange,
  getRowId,
  getSubRows,
  startsCollapsed,
  rowClassName,
}: DataTableProps<TData>) {
  const [sorting, setSorting] = React.useState<SortingState>([])
  const [internalColumnFilters, setInternalColumnFilters] =
    React.useState<ColumnFiltersState>([])
  const columnFilters = controlledColumnFilters ?? internalColumnFilters
  const setColumnFilters = onColumnFiltersChange ?? setInternalColumnFilters
  // Parents the user toggled, keyed by row id; every other parent is as it
  // started, which is open unless `startsCollapsed` says otherwise.
  // TanStack's `expanded: true` opens everything too, but its first toggle
  // turns `true` into the ids visible at that moment, so a parent filtered
  // out just then, or one a live query adds later, comes back collapsed.
  // The table reads this record through `getIsRowExpanded`, and a bare
  // `row.toggleExpanded()` still toggles: it adds an id that is absent and
  // drops one that is present.
  const [toggled, setToggled] = React.useState<ExpandedStateList>({})
  // The page the user is on, with the filters and sort they turned to it
  // under. TanStack would go back to the first page itself, but on every
  // new `data` array as much as on a filter change, and the lists here are
  // rebuilt by a live query push or a parent's re-render; a reader on page
  // three would be sent back to page one by an unrelated event's count
  // moving. So the table keeps its page across data changes (see
  // `autoResetPageIndex` below) and starts over only when the filters or
  // sort change, as it did before.
  const [pagination, setPagination] = React.useState<PaginationState>({
    pageIndex: 0,
    pageSize,
  })
  const [pagedUnder, setPagedUnder] = React.useState({ columnFilters, sorting })

  const table = useTable({
    features: dataTableFeatures,
    data,
    columns,
    getRowId,
    getSubRows,
    filterFromLeafRows: true,
    manualPagination,
    paginateExpandedRows: false,
    autoResetPageIndex: false,
    // TanStack would also empty this record on every new `data` array, which
    // here reopens whatever the user collapsed.
    autoResetExpanded: false,
    getIsRowExpanded: (row) =>
      !!toggled[row.id] === !!startsCollapsed?.(row.original),
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onExpandedChange: (updater) =>
      setToggled((previous) => {
        const next = functionalUpdate(updater, previous)
        // TanStack's `true` means everything open: here, back to the start.
        return next === true ? {} : next
      }),
    onPaginationChange: setPagination,
    state: { sorting, columnFilters, expanded: toggled, pagination },
  })

  // Settle the page for this render: the first one under new filters or
  // sort, and never past the last when the list shrank under the reader (a
  // live query dropping rows). The page count does not depend on the page,
  // so it can be read here; a state set during render re-renders before
  // anything is committed, so an empty page past the end never shows.
  const restarted =
    pagedUnder.columnFilters !== columnFilters || pagedUnder.sorting !== sorting
  const lastPageIndex = Math.max(table.getPageCount() - 1, 0)
  const pageIndex = restarted
    ? 0
    : Math.min(pagination.pageIndex, lastPageIndex)
  if (restarted) {
    setPagedUnder({ columnFilters, sorting })
  }
  if (pageIndex !== pagination.pageIndex) {
    setPagination((previous) => ({ ...previous, pageIndex }))
  }

  const tableElement = React.useRef<HTMLTableElement>(null)
  function turned() {
    if (!pagesStartAtTop || !tableElement.current) return
    focusRegion(tableElement.current)
    tableElement.current.scrollIntoView({ block: 'start' })
  }

  const rows = table.getRowModel().rows
  const pageCount = table.getPageCount()
  const currentPageSize = table.state.pagination.pageSize
  // Only surface pagination controls once there are more rows than the smallest
  // page size — small tables shouldn't carry an empty footer. Nested rows don't
  // count: they stay on their parent's page.
  const showFooter =
    !manualPagination &&
    table.getCoreRowModel().rows.length > pageSizeOptions[0]

  return (
    <div className="flex flex-col gap-4">
      {toolbar ? toolbar(table) : null}

      <Table
        ref={tableElement}
        className={cn('focus-visible:focus-ring-inset', className)}
        size={size}
      >
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <TableHead
                  key={header.id}
                  data-column={header.column.id}
                  className={columnClassName(header.column.columnDef.meta)}
                >
                  {header.isPlaceholder
                    ? null
                    : flexRender(
                        header.column.columnDef.header,
                        header.getContext(),
                      )}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={columns.length}
                className="h-24 text-center text-gray-a11"
              >
                {noResultsLabel}
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row) => (
              <TableRow
                key={row.id}
                className={cn(
                  onRowClick && 'cursor-pointer',
                  rowClassName?.(row),
                )}
                onClick={
                  onRowClick ? () => onRowClick(row.original) : undefined
                }
              >
                {row.getAllCells().map((cell) => (
                  <TableCell
                    key={cell.id}
                    data-column={cell.column.id}
                    className={columnClassName(cell.column.columnDef.meta)}
                  >
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      {showFooter ? (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <p className="text-sm text-gray-a11">Rows per page</p>
            <Select
              value={String(currentPageSize)}
              onValueChange={(value) => table.setPageSize(Number(value))}
            >
              <SelectTrigger
                size="sm"
                className="w-16"
                aria-label="Rows per page"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pageSizeOptions.map((option) => (
                  <SelectItem key={option} value={String(option)}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {pageCount > 1 ? (
            <div className="flex items-center gap-2">
              <p className="text-sm text-gray-a11 tabular-nums">
                Page {table.state.pagination.pageIndex + 1} of {pageCount}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  table.previousPage()
                  turned()
                }}
                disabled={!table.getCanPreviousPage()}
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  table.nextPage()
                  turned()
                }}
                disabled={!table.getCanNextPage()}
              >
                Next
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export function DataTableColumnHeader<TData extends RowData, TValue>({
  column,
  title,
  className,
}: {
  column: DataTableColumn<TData, TValue>
  title: string
  className?: string
}) {
  if (!column.getCanSort()) {
    return <span className={cn('font-bold', className)}>{title}</span>
  }

  const sorted = column.getIsSorted()

  return (
    <Button
      type="button"
      variant="ghost"
      size="default"
      // A sortable header is a ghost button at the table's own text size that
      // keeps the header's weight. The negative margin cancels its padding to
      // align the label with the cell, without crossing the table's edge.
      // The table clips anything outside, so the outline sits inside too.
      className={cn(
        '-ml-2 pl-2 font-medium focus-visible:-outline-offset-2',
        className,
      )}
      onClick={() => column.toggleSorting(sorted === 'asc')}
    >
      {title}
      {sorted === 'asc' ? (
        <ArrowUp data-icon="inline-end" />
      ) : sorted === 'desc' ? (
        <ArrowDown data-icon="inline-end" />
      ) : (
        <ChevronsUpDown data-icon="inline-end" />
      )}
    </Button>
  )
}
