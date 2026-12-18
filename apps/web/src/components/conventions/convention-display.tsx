import { formatTournamentDateShort } from '@/components/tournaments/tournament-display'

export function formatConventionDateRange(
  startDate: number,
  endDate: number,
  timeZone: string,
) {
  const start = formatTournamentDateShort(startDate, timeZone)
  const end = formatTournamentDateShort(endDate, timeZone)
  return (
    (startDate === endDate ? start : start + ' – ' + end) +
    ' (' +
    timeZone +
    ')'
  )
}

export function formatSaleWindow(
  start: number | null | undefined,
  end: number,
  timeZone: string,
) {
  return start == null
    ? 'From publication until ' +
        formatTournamentDateShort(end, timeZone) +
        ' (' +
        timeZone +
        ')'
    : formatConventionDateRange(start, end, timeZone)
}
