import { formatTournamentDateShort } from '@/components/tournaments/tournament-display'

export function formatConventionDateRange(
  startDate: number,
  endDate: number,
  timeZone: string,
) {
  const start = formatTournamentDateShort(startDate, timeZone)
  const end = formatTournamentDateShort(endDate, timeZone)
  const range = startDate === endDate ? start : `${start} – ${end}`
  return `${range} (${timeZone})`
}

export function formatAdmissionWindow(
  start: number | null | undefined,
  end: number | null | undefined,
  timeZone: string,
) {
  if (start == null)
    return end == null
      ? 'All event dates'
      : `Through ${formatTournamentDateShort(end, timeZone)} (${timeZone})`
  if (end == null)
    return `From ${formatTournamentDateShort(start, timeZone)} (${timeZone})`
  return formatConventionDateRange(start, end, timeZone)
}

export function formatSaleWindow(
  start: number | null | undefined,
  end: number,
  timeZone: string,
) {
  return start == null
    ? `From publication until ${formatTournamentDateShort(end, timeZone)} (${timeZone})`
    : formatConventionDateRange(start, end, timeZone)
}
