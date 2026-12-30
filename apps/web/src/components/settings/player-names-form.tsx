import { useId } from 'react'
import {
  REAL_NAME_MAX_LENGTH,
  USERNAME_MAX_LENGTH,
  USERNAME_RULE,
  realName,
} from '@paper-pairings/shared/player-name'
import type { ReactNode } from 'react'
import type { PlayerNamesForm as Form } from '@paper-pairings/core'
import type { ListedAs } from '@paper-pairings/shared/player-name'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'

// The fields shared by account setup and settings. The caller supplies the
// buttons, which sit in a dialog footer in one and inline in the other.
export function PlayerNamesForm({
  form: { draft, errors, failure, busy, change, submit },
  children,
}: {
  form: Form
  children: ReactNode
}) {
  const id = useId()
  const text = (
    field: 'username' | 'firstName' | 'lastName',
    label: string,
    props: React.ComponentProps<'input'>,
    hint?: string,
  ) => (
    <Field data-invalid={!!errors[field]}>
      <FieldLabel htmlFor={`${id}-${field}`}>{label}</FieldLabel>
      <Input
        id={`${id}-${field}`}
        value={draft[field]}
        disabled={busy}
        aria-invalid={!!errors[field]}
        aria-describedby={
          errors[field] || hint ? `${id}-${field}-note` : undefined
        }
        onChange={(event) => change({ [field]: event.target.value })}
        {...props}
      />
      {errors[field] ? (
        <FieldError id={`${id}-${field}-note`}>{errors[field]}</FieldError>
      ) : hint ? (
        <FieldDescription id={`${id}-${field}-note`}>{hint}</FieldDescription>
      ) : null}
    </Field>
  )
  const choices: Array<[ListedAs, string, string]> = [
    ['username', 'Username', draft.username.trim()],
    ['realName', 'Real name', realName(draft)],
  ]

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <FieldGroup>
        {text(
          'username',
          'Username',
          {
            maxLength: USERNAME_MAX_LENGTH,
            autoComplete: 'username',
            autoCapitalize: 'none',
            spellCheck: false,
          },
          USERNAME_RULE,
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {text('firstName', 'First name', {
            maxLength: REAL_NAME_MAX_LENGTH,
            autoComplete: 'given-name',
          })}
          {text('lastName', 'Last name', {
            maxLength: REAL_NAME_MAX_LENGTH,
            autoComplete: 'family-name',
          })}
        </div>
        <FieldSet>
          <FieldLegend variant="label">List me on pairings by</FieldLegend>
          <RadioGroup
            aria-label="List me on pairings by"
            aria-invalid={!!errors.listedAs}
            aria-describedby={
              errors.listedAs
                ? `${id}-listed-error ${id}-listed-note`
                : `${id}-listed-note`
            }
            disabled={busy}
            value={draft.listedAs ?? ''}
            onValueChange={(value) => change({ listedAs: value as ListedAs })}
          >
            {choices.map(([value, label, preview]) => (
              <FieldLabel key={value} htmlFor={`${id}-listed-${value}`}>
                <Field orientation="horizontal">
                  <FieldContent>
                    <span>{label}</span>
                    {preview ? (
                      <span className="font-normal wrap-anywhere text-gray-a11">
                        {preview}
                      </span>
                    ) : null}
                  </FieldContent>
                  <RadioGroupItem id={`${id}-listed-${value}`} value={value} />
                </Field>
              </FieldLabel>
            ))}
          </RadioGroup>
          {errors.listedAs ? (
            <FieldError id={`${id}-listed-error`}>{errors.listedAs}</FieldError>
          ) : null}
          <FieldDescription id={`${id}-listed-note`}>
            Used on pairings, standings and your profile. Organizers of your
            events can always see your real name.
          </FieldDescription>
        </FieldSet>
        {failure ? <FieldError>{failure}</FieldError> : null}
      </FieldGroup>
      {children}
    </form>
  )
}
