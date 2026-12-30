import { useId } from 'react'

import {
  FIELDS_BY_KIND,
  TEMPLATE_FIELDS,
  TEMPLATE_SIZES,
} from '@paper-pairings/shared/broadcast-look'
import { ColorField, NumberField } from './color-field'
import { FileSelect } from './files'
import { layerName } from './layers'
import type { FileId, Library } from './files'
import type { DraftLayer, LayerChanges } from './layers'
import type { TemplateKind } from '@paper-pairings/shared/broadcast-look'
import type { ReactNode } from 'react'
import { SectionHeader } from '@/components/shared/section-header'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

type Of<TType extends DraftLayer['type']> = Extract<DraftLayer, { type: TType }>
type SetFile = (
  key: 'file' | 'font' | 'lost' | 'won',
) => (fileId: FileId | null, replaces?: FileId | null) => void
type PanelProps<TLayer> = {
  change: (changes: Partial<TLayer>) => void
  setFile: SetFile
  kind: TemplateKind
  layer: TLayer
  library: Library
}

// Everything about the selected layer, with exact numbers for its box.
export function LayerPanel({
  kind,
  layer,
  library,
  onChange,
}: {
  kind: TemplateKind
  layer: DraftLayer
  library: Library
  onChange: (changes: LayerChanges) => void
}) {
  const { height, width } = TEMPLATE_SIZES[kind]
  const { h, w, x, y } = layer.box
  const box = (label: string, key: 'x' | 'y' | 'w' | 'h', max: number) => (
    <NumberField
      label={label}
      min={key === 'w' || key === 'h' ? 1 : 0}
      max={max}
      value={layer.box[key]}
      onChange={(value) => onChange({ box: { ...layer.box, [key]: value } })}
    />
  )
  // Another layer can be selected and this one again while an upload runs, so
  // it lands only where nothing else was chosen meanwhile.
  const setFile: SetFile = (key) => (fileId, replaces) =>
    onChange((now) =>
      replaces === undefined ||
      (now as Record<string, unknown>)[key] === replaces
        ? { [key]: fileId }
        : {},
    )
  const props = { change: onChange, kind, library, setFile }
  return (
    <section className="flex flex-col gap-4">
      <SectionHeader title={layerName(layer, library.files)} />
      {layer.type === 'text' ? (
        <TextPanel {...props} layer={layer} />
      ) : layer.type === 'image' ? (
        <Labelled label="Image">
          {(id) => (
            <FileSelect
              id={id}
              kind="image"
              library={library}
              value={layer.file}
              onChange={setFile('file')}
            />
          )}
        </Labelled>
      ) : layer.type === 'box' ? (
        <BoxPanel {...props} layer={layer} />
      ) : (
        layer.type === 'games' && <GamesPanel {...props} layer={layer} />
      )}
      <div className="grid grid-cols-4 gap-2">
        {box('Left', 'x', width - w)}
        {box('Top', 'y', height - h)}
        {box('Width', 'w', width - x)}
        {box('Height', 'h', height - y)}
      </div>
    </section>
  )
}

function Labelled({
  children,
  label,
}: {
  children: (id: string) => ReactNode
  label: string
}) {
  const id = useId()
  return (
    <Field className="min-w-0 flex-1">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children(id)}
    </Field>
  )
}

function Choice<TValue extends string>({
  label,
  onChange,
  options,
  value,
}: {
  label: string
  onChange: (value: TValue) => void
  options: ReadonlyArray<readonly [TValue, string]>
  value: TValue
}) {
  return (
    <Labelled label={label}>
      {(id) => (
        <Select
          value={value}
          onValueChange={(next) => onChange(next as TValue)}
        >
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {options.map(([option, name]) => (
                <SelectItem key={option} value={option}>
                  {name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )}
    </Labelled>
  )
}

function Check({
  checked,
  label,
  onChange,
}: {
  checked: boolean
  label: string
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="flex min-h-8 items-center gap-2 text-sm">
      <Checkbox
        checked={checked}
        onCheckedChange={(next) => onChange(next === true)}
      />
      {label}
    </label>
  )
}

function TextPanel({
  change,
  kind,
  layer,
  library,
  setFile,
}: PanelProps<Of<'text'>>) {
  const { shadow } = layer
  return (
    <>
      <Choice
        label="Shows"
        value={layer.field}
        options={FIELDS_BY_KIND[kind].map(
          (field) => [field, TEMPLATE_FIELDS[field]] as const,
        )}
        onChange={(field) => change({ field })}
      />
      {layer.field === 'text' && (
        <Labelled label="Text">
          {(id) => (
            <Input
              id={id}
              maxLength={120}
              value={layer.text}
              onChange={(event) => change({ text: event.target.value })}
            />
          )}
        </Labelled>
      )}
      <Labelled label="Font">
        {(id) => (
          <FileSelect
            id={id}
            kind="font"
            library={library}
            none="Built-in font"
            value={layer.font}
            onChange={setFile('font')}
          />
        )}
      </Labelled>
      <div className="flex items-end gap-2">
        <NumberField
          label="Size"
          min={6}
          max={600}
          value={layer.size}
          onChange={(size) => change({ size })}
        />
        <NumberField
          label="Lines"
          min={1}
          max={6}
          value={layer.lines}
          onChange={(lines) => change({ lines })}
        />
        <NumberField
          label="Spacing"
          min={-0.2}
          max={1}
          step={0.01}
          value={layer.spacing}
          onChange={(spacing) => change({ spacing })}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Long text shrinks to half its size at most, then ends in “…”. A font
        with only one weight ignores the weight.
      </p>
      <div className="flex gap-2">
        <Choice
          label="Weight"
          value={String(layer.weight)}
          options={[
            ['400', 'Regular'],
            ['500', 'Medium'],
            ['600', 'Semibold'],
            ['700', 'Bold'],
          ]}
          onChange={(weight) => change({ weight: Number(weight) })}
        />
        <Choice
          label="Align"
          value={layer.align}
          options={[
            ['left', 'Left'],
            ['center', 'Center'],
            ['right', 'Right'],
          ]}
          onChange={(align) => change({ align })}
        />
      </div>
      <ColorField
        label="Color"
        transparency
        value={layer.color}
        onChange={(color) => change({ color })}
      />
      <Check
        label="All capitals"
        checked={layer.uppercase}
        onChange={(uppercase) => change({ uppercase })}
      />
      <Check
        label="Shadow"
        checked={shadow !== null}
        onChange={(on) =>
          change({ shadow: on ? { color: '#000000', offset: 3 } : null })
        }
      />
      {shadow && (
        <div className="flex items-end gap-2">
          <ColorField
            label="Shadow color"
            transparency
            value={shadow.color}
            onChange={(color) => change({ shadow: { ...shadow, color } })}
          />
          <NumberField
            label="Distance"
            min={0}
            max={40}
            value={shadow.offset}
            onChange={(offset) => change({ shadow: { ...shadow, offset } })}
          />
        </div>
      )}
    </>
  )
}

function BoxPanel({ change, layer: { border, fill } }: PanelProps<Of<'box'>>) {
  return (
    <>
      <Check
        label="Fill"
        checked={fill !== null}
        onChange={(on) => change({ fill: on ? '#000000' : null })}
      />
      {fill && (
        <ColorField
          label="Fill color"
          transparency
          value={fill}
          onChange={(color) => change({ fill: color })}
        />
      )}
      <Check
        label="Border"
        checked={border !== null}
        onChange={(on) =>
          change({ border: on ? { color: '#ffffff', width: 2 } : null })
        }
      />
      {border && (
        <div className="flex items-end gap-2">
          <ColorField
            label="Border color"
            transparency
            value={border.color}
            onChange={(color) => change({ border: { ...border, color } })}
          />
          <NumberField
            label="Thickness"
            min={1}
            max={100}
            value={border.width}
            onChange={(width) => change({ border: { ...border, width } })}
          />
        </div>
      )}
    </>
  )
}

function GamesPanel({
  change,
  layer: { color, lost, side, won },
  library,
  setFile,
}: PanelProps<Of<'games'>>) {
  return (
    <>
      <Choice
        label="Player"
        value={side}
        options={[
          ['left', 'Left player'],
          ['right', 'Right player'],
        ]}
        onChange={(next) => change({ side: next })}
      />
      {(['won', 'lost'] as const).map((key) => (
        <Labelled
          key={key}
          label={key === 'won' ? 'Image for a win' : 'Image for no win yet'}
        >
          {(id) => (
            <FileSelect
              id={id}
              kind="image"
              library={library}
              none={won || lost ? 'Nothing' : 'Dot'}
              value={key === 'won' ? won : lost}
              onChange={setFile(key)}
            />
          )}
        </Labelled>
      ))}
      {!won && !lost && (
        <ColorField
          label="Dot color"
          transparency
          value={color}
          onChange={(next) => change({ color: next })}
        />
      )}
    </>
  )
}
