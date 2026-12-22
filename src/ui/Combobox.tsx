import { useId, useRef, useState } from 'react'

export interface Option { value: string; detail?: string; key?: string }

/** A text field that suggests as you type, and accepts something new. */
export function Combobox({ label, value, options, onChange, onPick, placeholder, autoFocus }: {
  label: string
  value: string
  options: Option[]
  onChange: (value: string) => void
  onPick?: (option: Option) => void
  placeholder?: string
  autoFocus?: boolean
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState(false)
  const [active, setActive] = useState(-1)
  const list = useRef<HTMLUListElement>(null)

  const query = typed ? value.trim().toLowerCase() : ''
  const terms = query.split(/\s+/)
  const shown = options.filter((o) => !query || terms.every((t) => `${o.value} ${o.detail ?? ''}`.toLowerCase().includes(t))).slice(0, 60)
  const expanded = open && shown.length > 0 && !(shown.length === 1 && shown[0].value === value && !shown[0].detail)

  const pick = (option: Option) => {
    onChange(option.value)
    onPick?.(option)
    setOpen(false)
    setTyped(false)
    setActive(-1)
  }
  const move = (to: number) => {
    setActive(to)
    list.current?.children[to]?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <div className="field combo">
      <label htmlFor={id}>{label}</label>
      <input
        id={id} role="combobox" autoComplete="off" autoCapitalize="words" spellCheck={false} value={value} placeholder={placeholder} autoFocus={autoFocus}
        aria-expanded={expanded} aria-controls={`${id}-list`} aria-activedescendant={active >= 0 && expanded ? `${id}-${active}` : undefined}
        onFocus={(e) => { setOpen(true); setTyped(false); e.target.select() }}
        onClick={() => setOpen(true)}
        onBlur={() => { setOpen(false); setActive(-1) }}
        onChange={(e) => { onChange(e.target.value); setTyped(true); setOpen(true); setActive(-1) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (!expanded) return setOpen(true)
            const step = e.key === 'ArrowDown' ? 1 : -1
            move((active + step + shown.length) % shown.length)
          } else if (e.key === 'Enter' && expanded && active >= 0) {
            e.preventDefault()
            pick(shown[active])
          } else if (e.key === 'Escape' && expanded) {
            e.preventDefault()
            e.stopPropagation()
            setOpen(false)
          }
        }}
      />
      {expanded && (
        <ul ref={list} id={`${id}-list`} role="listbox" aria-label={label} className="combo-list">
          {shown.map((option, i) => (
            <li key={option.key ?? option.value} id={`${id}-${i}`} role="option" aria-selected={i === active} className={i === active ? 'active' : ''}
              onMouseDown={(e) => e.preventDefault()} onClick={() => pick(option)}>
              <span>{option.value}</span>
              {option.detail && <small>{option.detail}</small>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
