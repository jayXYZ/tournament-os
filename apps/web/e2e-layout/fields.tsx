import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxValue,
} from '@/components/ui/combobox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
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
        </main>
      </body>
    </html>
  )
}
