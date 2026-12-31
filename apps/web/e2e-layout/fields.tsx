import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
  ComboboxValue,
} from '@/components/ui/combobox'
import { Calendar } from '@/components/ui/calendar'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupInput } from '@/components/ui/input-group'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import appCss from '@/styles/app.css?url'

// The dev gallery puts these translucent controls over a dotted gradient.
// Isolate the primitives on the app's plain background for solid-color samples.
export function Fields() {
  return (
    <html
      className={
        matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
      }
    >
      <head>
        <link rel="stylesheet" href={appCss} />
      </head>
      <body>
        <main className="grid gap-4 p-4">
          <h1>Format controls</h1>
          {[false, true].map((disabled) => (
            <Select key={String(disabled)} disabled={disabled}>
              <SelectTrigger
                aria-label={disabled ? 'Disabled select' : 'Format'}
              >
                <SelectValue placeholder="Pick a format" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Modern">Modern</SelectItem>
              </SelectContent>
            </Select>
          ))}
          {(['Active', 'Read only', 'Disabled'] as const).map((state) => (
            <Combobox
              key={state}
              multiple
              defaultValue={['Modern']}
              disabled={state === 'Disabled'}
              readOnly={state === 'Read only'}
            >
              <ComboboxChips>
                <ComboboxValue>
                  {(values: Array<string>) => (
                    <>
                      {values.map((value) => (
                        <ComboboxChip key={value}>{value}</ComboboxChip>
                      ))}
                      <ComboboxChipsInput
                        aria-label={state}
                        placeholder="Add a format"
                      />
                    </>
                  )}
                </ComboboxValue>
              </ComboboxChips>
            </Combobox>
          ))}
          <Input aria-label="Active text" defaultValue="Friday" />
          <Input aria-label="Read-only text" defaultValue="Friday" readOnly />
          <Input aria-label="Disabled text" defaultValue="Friday" disabled />
          <Combobox items={['Modern', 'Legacy']}>
            <ComboboxInput aria-label="Grouped formats" />
            <ComboboxContent>
              <ComboboxList>
                <ComboboxGroup>
                  <ComboboxLabel>Constructed</ComboboxLabel>
                  <ComboboxItem value="Modern">Modern</ComboboxItem>
                </ComboboxGroup>
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
          <Calendar
            mode="range"
            defaultMonth={new Date(2026, 8, 1)}
            selected={{
              from: new Date(2026, 8, 22),
              to: new Date(2026, 8, 23),
            }}
          />
          <Invalid />
        </main>
      </body>
    </html>
  )
}

// The gallery covers invalid text, select and checkbox fields. Add the
// composite and round controls that also change their focus color.
function Invalid() {
  return (
    <>
      <InputGroup>
        <InputGroupInput aria-label="Invalid group" aria-invalid />
      </InputGroup>
      <Combobox multiple>
        <ComboboxChips>
          <ComboboxChipsInput aria-label="Invalid chips" aria-invalid />
        </ComboboxChips>
      </Combobox>
      <Textarea aria-label="Invalid notes" aria-invalid />
      <Select>
        <SelectTrigger aria-label="Invalid select" aria-invalid>
          <SelectValue placeholder="Pick a format" />
        </SelectTrigger>
      </Select>
      <Checkbox aria-label="Invalid checkbox" aria-invalid />
      <Switch aria-label="Invalid switch" aria-invalid />
      <RadioGroup>
        <RadioGroupItem value="swiss" aria-label="Invalid radio" aria-invalid />
      </RadioGroup>
    </>
  )
}
