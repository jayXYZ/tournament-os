import type { ReactNode } from 'react'
import { SectionHeader } from '@/components/shared/section-header'

// One topic on the account settings page: what it is beside its controls,
// stacked where there isn't room for both.
export function SettingsSection({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <section className="grid grid-cols-1 gap-x-12 gap-y-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.75fr)]">
      <SectionHeader title={title} description={description} />
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
    </section>
  )
}
