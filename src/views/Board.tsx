import { ArrowUp, Check, ChevronLeft, ChevronRight, CircleQuestionMark, LoaderCircle, Plus, ScanText, Settings, Share, Square, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Field } from '../field/engine'
import { dayScene, monthsScene, pilesScene, shortNames, weekScene, whenText, type Pile, type Scene } from '../field/layout'
import { DAYS, addDays, formatDay, formatLong, formatShort, fromKey, todayKey, weekOf, weekdayName } from '../lib/dates'
import type { Lookup } from '../lib/ask'
import { blankCase, cancelCases, casesOn, deleteCases, newId, patchCase, putCases } from '../lib/planner'
import { isWaiting, outlook, tally, type Group } from '../lib/query'
import { QUICK, readTypedCase, type QuickAnswer } from '../lib/quick'
import { shareDays } from '../lib/share'
import { countBy, isAddOn, overdueAt } from '../lib/stats'
import { byTime, toMinutes } from '../lib/time'
import type { Case } from '../lib/types'
import { ask, clearAsk, stopAsking, useAsk } from '../state/ask'
import { addDemoShots, addFiles, addsOn, applyReady, clearImport, currentPlan, useImport } from '../state/import'
import { isDemo, showToast, update, usePlanner, hideToast } from '../state/store'
import { useSync } from '../state/sync'
import { useApp, type Zoom } from '../ui/app-context'
import { CaseRow, FacilityFilter } from '../ui/bits'
import { Sheet } from '../ui/Sheet'

const ZOOMS: { id: Zoom; name: string }[] = [{ id: 'day', name: 'Day' }, { id: 'week', name: 'Week' }, { id: 'months', name: 'Months' }]
type SortBy = 'week' | 'surgeon' | 'hospital' | 'procedure' | 'weekday'
const SORTS: { id: SortBy; name: string }[] = [{ id: 'week', name: 'By week' }, { id: 'surgeon', name: 'By surgeon' }, { id: 'hospital', name: 'By hospital' }, { id: 'procedure', name: 'By procedure' }, { id: 'weekday', name: 'By day' }]
interface Note { headline: string; detail: ReactNode; actions?: ReactNode; only?: string[] }

const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const B = ({ children }: { children: ReactNode }) => <b>{children}</b>

function sortInto(cases: Case[], by: Group | SortBy, weekStartDay: string): Pile[] {
  if (by === 'weekday') return DAYS.map((name) => ({ name, cases: cases.filter((c) => weekdayName(c.date) === name) })).filter((p) => p.cases.length)
  if (by === 'month' || by === 'week' || by === 'day') {
    const name = (c: Case) => (by === 'month' ? c.date.slice(0, 7) : by === 'day' ? c.date : weekOf(c.date, weekStartDay)[0])
    return countBy(cases, name).sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ cases: p.cases, name: by === 'month' ? fromKey(`${p.name}-01`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : by === 'day' ? formatDay(p.name) : `Week of ${formatShort(p.name)}` }))
  }
  return countBy(cases, (c) => (by === 'hospital' ? c.facility : c[by]))
}

/** The AI answers in a sentence or three. The first one is the heading. */
export function splitAnswer(answer: string): [string, string] {
  const text = answer.replace(/\*\*/g, '').trim()
  const end = text.search(/[.!?](\s|$)/)
  return end < 0 || end > 120 ? [text.length > 120 ? '' : text, text.length > 120 ? text : ''] : [text.slice(0, end + 1), text.slice(end + 1).trim()]
}

export function Board({ zoom, banner, hidden }: { zoom: Zoom; banner: ReactNode; hidden: boolean }) {
  const planner = usePlanner()
  const sync = useSync()
  const reader = useImport()
  const turns = useAsk()
  const { facility, date, setDate, go, openCase } = useApp()
  const today = todayKey()

  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const light = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const field = useRef<Field | null>(null)
  const from = useRef<{ x: number; y: number; w: number; h: number } | null>(null)

  const [size, setSize] = useState({ width: innerWidth, height: innerHeight, top: 200 })
  const [picked, setPicked] = useState<string | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [quick, setQuick] = useState<QuickAnswer | null>(null)
  const [turnId, setTurnId] = useState<string | null>(null)
  const [look, setLook] = useState(-1)
  const [back, setBack] = useState(0)
  const [sort, setSort] = useState<SortBy>('week')
  const [list, setList] = useState<{ title: string; cases: Case[] } | null>(null)
  const [explaining, setExplaining] = useState(false)
  const [draft, setDraft] = useState('')
  const [typing, setTyping] = useState(false)
  const wide = size.width >= 900

  const everything = useMemo(() => Object.values(planner.cases), [planner.cases])
  const cases = useMemo(() => (facility ? everything.filter((c) => c.facility === facility) : everything), [everything, facility])
  const plan = useMemo(() => currentPlan(planner, reader), [planner, reader])

  const turn = turns.find((t) => t.id === turnId) ?? null
  const thinking = Boolean(turn?.busy)
  // Of several counts behind an answer, the last one with cases is usually the point.
  const chosen = turn && !turn.busy ? (look >= 0 ? turn.lookups[look] : turn.lookups.findLast((l) => l.cases.length)) ?? null : null
  const answer: (Lookup & { headline: string; detail: string }) | null = quick
    ?? (turn && !turn.busy && !turn.error ? { ...(chosen ?? { label: '', cases: [] }), headline: splitAnswer(turn.answer)[0], detail: splitAnswer(turn.answer)[1] } : null)

  const calm = useCallback(() => { setNote(null); setQuick(null); setTurnId(null); setLook(-1); setPicked(null) }, [])
  const zoomTo = useCallback((next: Zoom, day?: string) => {
    calm()
    if (day) setDate(day)
    stage.current?.scrollTo(0, 0)
    go(next)
  }, [calm, go, setDate])

  // --- What the heading says ----------------------------------------------

  const ready = plan.items.filter((i) => i.state === 'ready')
  const check = plan.items.filter((i) => i.state === 'check')
  const reading = reader.uploads.filter((u) => u.status === 'reading').length
  const failed = reader.uploads.filter((u) => u.status === 'failed').length
  const importing = reader.uploads.length > 0
  const waiting = overdueAt(planner, facility)
  const week = weekOf(date, planner.weekStartDay)
  const months = zoom === 'months' ? { back, only: null as Set<string> | null } : null

  const settle = (left: Case[]) => () => {
    const day = left[0]?.date
    if (left.length && left.every((c) => c.date === day)) {
      zoomTo('day', day)
      setNote({ headline: `Did ${left.length === 1 ? 'this one' : `these ${left.length}`} happen?`, detail: `Fast tracked for ${weekdayName(day)}, but not in the Salesforce list. Tap one to settle it.`, only: left.map((c) => c.id), actions: <button type="button" className="soft" onClick={() => zoomTo('week', day)}>Back to the week</button> })
    } else go('settle')
  }

  const apply = () => {
    const box = card.current?.getBoundingClientRect()
    from.current = box ? { x: box.x, y: box.y, w: box.width, h: box.height } : null
    const matched = ready.filter((i) => i.action === 'reconcile' && !addsOn(i)).length
    const added = ready.filter(addsOn).length
    const other = ready.length - matched - added
    const { items, missing, finished } = applyReady('Saved to your planner')
    const dates = items.map((i) => i.reading.date).filter(Boolean).sort()
    calm()
    // Go where most of it lands.
    const weeks = countBy(dates.map((d) => ({ ...blankCase(d) })), (c) => weekOf(c.date, planner.weekStartDay)[0])
    if (weeks.length === 1 || (weeks[0] && weeks[0].cases.length > dates.length * .7)) { setDate(countBy(weeks[0].cases, (c) => c.date)[0].name); go('week') }
    else if (weeks.length) { setBack(0); setSort('week'); go('months') }
    setNote({
      headline: weeks.length > 1 ? `${some(weeks.length, 'week')} brought up to date.` : dates.length && dates.every((d) => d === dates[0]) ? `${weekdayName(dates[0])} is settled.` : 'All brought up to date.',
      detail: <>{matched > 0 && <><B>{matched}</B> matched your fast tracks. </>}{added > 0 && <><B>{added}</B> {added === 1 ? 'was' : 'were'} added on. </>}{other > 0 && <><B>{other}</B> other {other === 1 ? 'change' : 'changes'}. </>}{missing.length > 0 && `${some(missing.length, 'fast track')} ${missing.length === 1 ? 'was' : 'were'} not on the list.`}</>,
      actions: <>
        {!finished && check.length > 0 && <button type="button" className="solid" onClick={() => { hideToast(); go('settle') }}>Answer {some(check.length, 'question')}</button>}
        {missing.length > 0 && <button type="button" className={finished ? 'solid' : 'soft'} onClick={settle(missing)}>Look at {missing.length === 1 ? 'it' : `those ${missing.length}`}</button>}
      </>,
    })
  }

  // Choosing, pasting or dropping pictures all count as an answer to the panel.
  useEffect(() => setExplaining(false), [reader.uploads.length])
  const choose = () => {
    if (!isDemo && !sync.email) setExplaining(false)
    if (isDemo) { calm(); addDemoShots() } else if (sync.email) files.current?.click(); else go('setup')
  }
  const signInFirst = (what: string) => { calm(); setNote({ headline: `Sign in to ${what}.`, detail: 'It uses the same account that keeps your phone and computer in step.', actions: <button type="button" className="solid" onClick={() => go('setup')}>Go to sign in</button> }) }

  const share = async (which: string[]) => {
    const parts = which.map((day) => ({ date: day, cases: casesOn(planner, day, facility).filter((c) => c.fastTracking) })).filter((d) => d.cases.length)
    if (!parts.length) return showToast('Nothing is fast tracked here yet')
    try {
      const message = await shareDays(parts)
      if (message) showToast(message)
    } catch { showToast('The picture could not be made. Try again.', { tone: 'error' }) }
  }

  const step = (n: number) => {
    calm()
    if (zoom === 'months') return setBack((b) => Math.max(0, b - n * (wide ? 8 : 6)))
    if (zoom === 'week') return setDate(addDays(date, 7 * n))
    let next = addDays(date, n)
    // Weekends are skipped unless something is on them.
    while ([0, 6].includes(fromKey(next).getDay()) && !cases.some((c) => c.date === next)) next = addDays(next, n)
    setDate(next)
  }

  // --- Where the cases sit -------------------------------------------------

  const frame = { width: size.width, height: size.height, top: size.top, foot: wide ? 108 : 150, wide }
  const clock = new Date().getHours() * 60 + new Date().getMinutes()
  let scene: Scene
  let only: Set<string> | null = note?.only ? new Set(note.only) : null
  let overview: ReturnType<typeof monthsScene> | null = null
  const lookedUp = answer?.cases.length ? new Set(answer.cases.map((c) => c.id)) : null
  if (answer?.ahead) {
    const next = outlook(planner, {}, 8, today).ahead.filter((w) => w.expectedTotal !== null).map((w) => ({ week: w.start, total: Math.max(w.expectedTotal!, w.fastTracked + w.addOns) }))
    overview = monthsScene(cases, planner.weekStartDay, frame, { expect: quick ? next.slice(1, 2) : next, only: lookedUp, today })
    scene = overview.scene
  } else if (answer && lookedUp && answer.by && answer.by !== 'week') scene = pilesScene(sortInto(answer.cases, answer.by, planner.weekStartDay), frame)
  else if (answer && lookedUp) { overview = monthsScene(everything, planner.weekStartDay, frame, { only: lookedUp, back: 0, today }); scene = overview.scene }
  else if (months) {
    overview = monthsScene(cases, planner.weekStartDay, frame, { back, today })
    scene = sort === 'week' ? overview.scene : pilesScene(sortInto(overview.shown, sort, planner.weekStartDay), frame)
  } else scene = zoom === 'week' ? weekScene(cases, date, planner.weekStartDay, frame, today) : dayScene(cases, date, frame, date === today ? clock : null, note?.only)

  // --- Engine --------------------------------------------------------------

  // First of the layout effects, so the ones below always have it.
  useLayoutEffect(() => {
    const engine = new Field(canvas.current!, stage.current!, light.current!)
    field.current = engine
    engine.recolor()
    const theme = new MutationObserver(() => engine.recolor())
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    void document.fonts?.ready.then(() => engine.wake())
    return () => { theme.disconnect(); engine.destroy(); field.current = null }
  }, [])
  useLayoutEffect(() => {
    const measure = () => {
      const box = head.current!.getBoundingClientRect()
      const next = { width: innerWidth, height: stage.current!.clientHeight, top: Math.round(box.bottom + (innerWidth >= 900 ? 34 : 20)) }
      setSize((now) => (now.width === next.width && now.height === next.height && Math.abs(now.top - next.top) < 2 ? now : next))
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(head.current!)
    watch.observe(stage.current!)
    return () => watch.disconnect()
  }, [])
  useLayoutEffect(() => { field.current?.resize(size.width, size.height, wide) }, [size, wide])
  useLayoutEffect(() => { field.current?.setCases(cases, from.current); from.current = null }, [cases])
  useLayoutEffect(() => { field.current?.setScene(scene, only) })
  useLayoutEffect(() => { field.current?.think(thinking) }, [thinking])
  useLayoutEffect(() => { field.current?.pick(picked) }, [picked])
  const tall = scene.bottom + frame.foot > size.height
  useLayoutEffect(() => { field.current?.setFade(tall ? size.top : 0) }, [tall, size.top])

  // The iPhone keyboard covers a bar at the bottom unless it is moved up.
  useEffect(() => {
    const view = visualViewport
    if (!view) return
    const lift = () => document.documentElement.style.setProperty('--keys', `${Math.max(0, Math.round(innerHeight - view.height - view.offsetTop))}px`)
    view.addEventListener('resize', lift)
    view.addEventListener('scroll', lift)
    return () => { view.removeEventListener('resize', lift); view.removeEventListener('scroll', lift) }
  }, [])

  useEffect(() => {
    if (hidden) return
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return
      if (e.key === 'Escape') { setPicked(null); target.blur?.(); return }
      if (/^(input|select|textarea)$/i.test(target.tagName)) return
      if (e.key === '/') { e.preventDefault(); input.current?.focus() }
      else if (['1', '2', '3'].includes(e.key)) zoomTo(ZOOMS[Number(e.key) - 1].id)
      else if (e.key === 'ArrowLeft') step(-1)
      else if (e.key === 'ArrowRight') step(1)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  const tap = (e: React.MouseEvent) => {
    const found = field.current?.hit(e.clientX, e.clientY)
    if (!found) return
    const { id, region } = found
    const target = region?.target
    if (target && 'week' in target) {
      const inWeek = weekOf(today, planner.weekStartDay)[0] === target.week
      return zoomTo('week', inWeek ? today : addDays(target.week, planner.weekStartDay === 'Monday' ? 0 : 1))
    }
    if (target && 'gap' in target) return setNote({ headline: `Nothing saved from ${formatShort(target.gap[0])} to ${formatShort(target.gap[1])}.`, detail: 'These weeks are missing, not empty, so they are left out of every average. Read the Procedures lists for those dates, as many at once as you like.', actions: <button type="button" className="solid" onClick={() => setExplaining(true)}>Update from Salesforce</button> })
    if (target && 'group' in target) {
      const source = answer ? answer.cases : overview?.shown ?? []
      const pile = sortInto(source, answer?.by ?? sort, planner.weekStartDay).find((p) => p.name === target.group)
      return pile && setList({ title: `${pile.name}, ${some(pile.cases.length, 'case')}`, cases: pile.cases })
    }
    if (id) return setPicked(id === picked ? null : id)
    if (target && 'day' in target) return zoomTo('day', target.day)
    setPicked(null)
  }
  const hover = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return
    const found = field.current?.hit(e.clientX, e.clientY)
    const single = zoom !== 'months' && !answer
    field.current?.hover(single ? found?.id ?? null : null)
    stage.current!.style.cursor = (single && found?.id) || found?.region ? 'pointer' : ''
  }
  // A swipe turns the page, a pinch changes the zoom.
  const touch = useRef<{ x: number; y: number; spread: number } | null>(null)
  const spread = (e: React.TouchEvent) => (e.touches.length > 1 ? Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY) : 0)
  const zoomBy = (n: number) => { const next = ZOOMS[ZOOMS.findIndex((z) => z.id === zoom) + n]; if (next) zoomTo(next.id) }
  const onTouchMove = (e: React.TouchEvent) => {
    const start = touch.current
    if (!start?.spread || e.touches.length < 2) return
    const ratio = spread(e) / start.spread
    if (ratio < .72 || ratio > 1.4) { touch.current = null; zoomBy(ratio < 1 ? 1 : -1) }
  }
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touch.current
    touch.current = null
    if (!start || start.spread) return
    const dx = e.changedTouches[0].clientX - start.x
    if (Math.abs(dx) > 64 && Math.abs(e.changedTouches[0].clientY - start.y) < 44 && !answer) step(dx < 0 ? 1 : -1)
  }

  // --- Asking and typing ---------------------------------------------------

  const send = (raw: string) => {
    const text = raw.trim()
    if (!text) return
    setDraft('')
    input.current?.blur()
    const same = QUICK.find((q) => q.question.toLowerCase() === text.toLowerCase())
    if (same) return runQuick(same.id)
    const typed = readTypedCase(planner, text, date, today)
    if (typed) return typed.complete ? add(typed.item) : openCase(typed.item, true)
    if (isDemo) { calm(); return setNote({ headline: 'The demo answers the four questions in the list.', detail: 'Your own planner answers anything about your cases, in your words.' }) }
    if (!sync.email) return signInFirst('ask about your cases')
    const id = ask(text)
    if (id) { calm(); setTurnId(id) }
  }
  const runQuick = (id: string) => { calm(); clearAsk(); setBack(0); stage.current?.scrollTo(0, 0); setQuick(QUICK.find((q) => q.id === id)!.run(planner, today)) }
  const add = (item: Case) => {
    from.current = null
    const saved = { ...item, id: newId() }
    update((p) => putCases(p, [saved]))
    zoomTo('week', saved.date)
    const mark = () => { update((p) => patchCase(p, saved.id, { fastTracking: true })); setNote(null) }
    setNote({
      headline: `${shortNames([saved.surgeon]).get(saved.surgeon)} is on ${saved.date === today ? 'today' : weekdayName(saved.date)}.`,
      detail: `${saved.procedure}${saved.time ? ` at ${saved.time}` : ''}, ${saved.facility}. ${saved.fastTracking ? 'Fast tracked.' : 'Not fast tracked yet.'}`,
      actions: <>{!saved.fastTracking && <button type="button" className="solid" onClick={mark}>It is fast tracked</button>}<button type="button" className="soft" onClick={() => { update((p) => deleteCases(p, [saved.id])); setNote(null) }}>Undo</button><button type="button" className="soft" onClick={() => openCase(saved)}>Edit</button></>,
    })
  }

  // --- Heading -------------------------------------------------------------

  const heading = ((): Note => {
    if (note) return note
    if (thinking) return { headline: turn!.question, detail: 'Counting your cases.', actions: <button type="button" className="soft" onClick={() => { stopAsking(); calm() }}><Square />Stop</button> }
    if (turn?.error) return { headline: 'That did not go through.', detail: turn.error, actions: <><button type="button" className="solid" onClick={() => { const id = ask(turn.question); if (id) setTurnId(id) }}>Try again</button><button type="button" className="soft" onClick={calm}>Close</button></> }
    if (answer) {
      const lookups = turn?.lookups.filter((l) => l.cases.length) ?? []
      return {
        headline: answer.headline, detail: answer.detail,
        actions: <>
          <button type="button" className="soft" onClick={calm}><X />Close</button>
          {lookups.length > 1 ? lookups.map((l) => <button key={l.label} type="button" className="soft" aria-pressed={l === chosen} onClick={() => setLook(turn!.lookups.indexOf(l))}>{l.label} ({l.cases.length})</button>) : null}
          {answer.cases.length > 0 && <button type="button" className="soft" onClick={() => setList({ title: answer.label, cases: answer.cases })}>See {answer.cases.length === 1 ? 'the case' : `all ${answer.cases.length}`}</button>}
        </>,
      }
    }
    if (importing) {
      const total = reader.uploads.length
      if (reading) return { headline: total === 1 ? 'Reading your screenshot.' : `Reading ${total} screenshots.`, detail: `${total > 1 ? `${total - reading} of ${total} done. ` : ''}Nothing changes until you say so.`, actions: <button type="button" className="soft" onClick={clearImport}>Cancel</button> }
      const matched = ready.filter((i) => i.action === 'reconcile' && !addsOn(i)).length
      const added = ready.filter(addsOn).length
      const other = ready.length - matched - added
      const review = <button type="button" className={ready.length ? 'soft' : 'solid'} onClick={() => go('settle')}>{check.length ? `Answer ${some(check.length, 'question')}` : 'Look it over'}</button>
      const trouble = failed > 0 && ` ${some(failed, 'picture')} could not be read.`
      if (ready.length) return {
        headline: `${some(ready.length, 'update')} ready.`,
        detail: <>{matched > 0 && <><B>{matched}</B> {matched === 1 ? 'matches a fast track' : 'match your fast tracks'}. </>}{added > 0 && <><B>{added}</B> {added === 1 ? 'is an add on' : 'are add ons'}. </>}{other > 0 && <><B>{other}</B> other {other === 1 ? 'change' : 'changes'}. </>}{check.length > 0 && <><B>{check.length}</B> {check.length === 1 ? 'needs' : 'need'} your answer.</>}{trouble}</>,
        actions: <><button type="button" className="solid" onClick={apply}>Apply {ready.length}</button>{review}<button type="button" className="soft" onClick={clearImport}>Discard</button></>,
      }
      if (check.length || failed || reader.uploads.some((u) => u.shot?.kind === 'unknown')) return { headline: check.length ? `${some(check.length, 'case')} ${check.length === 1 ? 'needs' : 'need'} your answer.` : 'Some pictures need a look.', detail: trouble || 'Everything else is already in your planner.', actions: <>{review}<button type="button" className="soft" onClick={clearImport}>Discard</button></> }
      return { headline: 'Nothing new in that one.', detail: 'Every row is already in your planner, so nothing was added twice.', actions: <button type="button" className="solid" onClick={clearImport}>Done</button> }
    }
    if (!everything.length) return { headline: 'Your planner is empty.', detail: 'Type a case below, or read a Salesforce screenshot. Sign in to open the planner you already have.', actions: !sync.email && !isDemo ? <button type="button" className="solid" onClick={() => go('setup')}>Go to sign in</button> : null }

    const nav = (
      <>
        {(zoom !== 'months' || overview?.earlier || overview?.later) && <>
          <button type="button" className="soft icon" aria-label="Earlier" disabled={zoom === 'months' && !overview?.earlier} onClick={() => step(-1)}><ChevronLeft /></button>
          <button type="button" className="soft icon" aria-label="Later" disabled={zoom === 'months' && !overview?.later} onClick={() => step(1)}><ChevronRight /></button>
        </>}
        {zoom === 'week' && !week.includes(today) && <button type="button" className="soft" onClick={() => zoomTo('week', today)}>This week</button>}
        {zoom === 'day' && date !== today && <button type="button" className="soft" onClick={() => zoomTo('day', today)}>Today</button>}
        {zoom === 'months' && <select className="soft" aria-label="Sort the cases" value={sort} onChange={(e) => { setPicked(null); setSort(e.target.value as SortBy) }}>{SORTS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
        <FacilityFilter />
        {zoom !== 'months' && <button type="button" className="soft icon" aria-label="Share the fast tracks as a picture" title="Share fast tracks" onClick={() => share(zoom === 'week' ? week : [date])}><Share /></button>}
      </>
    )
    if (zoom === 'day') {
      const mine = cases.filter((c) => c.date === date).sort(byTime)
      const t = tally(mine, today)
      const first = mine.find((c) => toMinutes(c.time) !== null)
      if (date < today) return { headline: !t.cases ? `Nothing saved for ${formatLong(date)}.` : t.waiting ? `${formatLong(date)} has ${t.waiting} left to settle.` : `${formatLong(date)} is settled.`, detail: t.cases ? <><B>{t.fastTracked}</B> fast tracked and <B>{t.addOns}</B> added on.</> : '', actions: nav }
      return { headline: `${t.cases ? some(t.cases, 'case') : 'No cases'} ${date === today ? 'today' : `on ${formatLong(date)}`}.`, detail: <>{first && `Starts at ${first.time} with ${first.surgeon || 'no surgeon yet'} at ${first.facility}. `}{t.other > 0 && <><B>{t.other}</B> still {t.other === 1 ? 'needs' : 'need'} fast tracking.</>}</>, actions: nav }
    }
    if (zoom === 'week') {
      const mine = cases.filter((c) => c.date >= week[0] && c.date <= week[6])
      const t = tally(mine, today)
      const counts = <><B>{t.fastTracked}</B> fast tracked and <B>{t.addOns}</B> added on.</>
      if (week.includes(today)) {
        const ahead = mine.filter((c) => c.date >= today && !c.reconciled)
        const planned = ahead.filter((c) => !c.fastTracking && !isAddOn(c)).length
        return {
          headline: ahead.length ? `${some(ahead.length, 'case')} still to come this week.` : 'Nothing more this week.',
          detail: <>{planned > 0 && <><B>{planned}</B> still {planned === 1 ? 'needs' : 'need'} fast tracking. </>}{waiting.length > 0 ? <><B>{waiting.length}</B> {waiting.length === 1 ? 'fast track is' : 'fast tracks are'} waiting on Salesforce. <button type="button" className="link" onClick={() => go('settle')}>Settle {waiting.length === 1 ? 'it' : 'them'}</button></> : !planned && t.cases > 0 && counts}</>,
          actions: nav,
        }
      }
      const name = `${formatShort(week[0])} to ${week[0].slice(0, 7) === week[6].slice(0, 7) ? fromKey(week[6]).getDate() : formatShort(week[6])}`
      return { headline: t.cases ? `${some(t.cases, 'case')}, ${name}.` : `Nothing ${week[6] < today ? 'saved' : 'planned'}, ${name}.`, detail: t.cases ? <>{counts}{t.waiting > 0 && <> <B>{t.waiting}</B> left to settle. <button type="button" className="link" onClick={() => go('settle')}>Settle {t.waiting === 1 ? 'it' : 'them'}</button></>}</> : '', actions: nav }
    }
    const mine = overview?.shown ?? []
    const t = tally(mine, today)
    const rate = outlook(planner, { hospital: facility || null }, 8, today).addOnsPerTenFastTracks
    return { headline: `${some(t.cases, 'case')}${mine.length ? `, ${formatShort(overview!.from)} to ${formatShort([mine.reduce((a, c) => (c.date > a ? c.date : a), ''), overview!.to].sort()[0])}` : ''}.`, detail: <><B>{t.fastTracked}</B> fast tracked, <B>{t.addOns}</B> added on.{rate !== null && <> In your full weeks, every 10 fast tracks came with about <B>{Math.round(rate)}</B> add ons.</>}</>, actions: nav }
  })()

  const inView = zoom === 'months' || answer ? [] : [...scene.places.keys()].map((id) => planner.cases[id]).filter(Boolean)
  const kinds = new Set((zoom === 'months' ? overview?.shown ?? cases : inView).map((c) => (c.fastTracking ? (c.reconciled ? 'done' : isWaiting(c, today) ? 'late' : 'fast') : isAddOn(c) ? 'add' : 'other')))
  const example = everything.find((c) => c.surgeon && c.procedure && c.date >= addDays(today, -90)) ?? everything.find((c) => c.surgeon && c.procedure)
  const long = heading.headline.length

  return (
    <div className="board" hidden={hidden} data-reading={importing && !note && !answer ? '' : undefined}>
      <div className="lamp" ref={light} />
      <div className="stage" ref={stage} onClick={tap} onPointerMove={hover} onPointerLeave={() => field.current?.hover(null)} onScroll={() => { field.current?.wake(); if (picked) setPicked(null) }}
        onTouchStart={(e) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, spread: spread(e) } }} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
        <canvas ref={canvas} aria-hidden />
        <div style={{ height: tall ? scene.bottom + frame.foot - size.height : 0 }} />
      </div>

      <header ref={head} className="say">
        {banner}
        <div className="say-row">
          <h1 aria-live="polite" data-long={long > 70 ? 2 : long > 38 ? 1 : undefined}>{heading.headline}</h1>
          <div className="tools">
            <button type="button" className="solid" onClick={() => setExplaining(true)} aria-label="Update from Salesforce"><ScanText /><span>Update from Salesforce</span></button>
            <button type="button" className="soft icon" onClick={() => go('setup')} aria-label="Setup"><Settings /></button>
          </div>
        </div>
        {heading.detail && <p>{heading.detail}</p>}
        {heading.actions && <div className="acts">{heading.actions}</div>}
      </header>

      {importing && !note && !answer && (
        <div className="reader" ref={card}>
          {reader.uploads.slice(-3).map((u, i, all) => <div key={u.id} className={u.status} style={{ '--turn': `${(i - all.length + 1) * 2.4 + 1}deg` } as React.CSSProperties}>{u.preview ? <img src={u.preview} alt="" /> : <Rows upload={u} />}</div>)}
          {reading > 0 && <p><LoaderCircle className="spin" />Reading</p>}
        </div>
      )}

      {/* The drawing, as a list, for keyboards and screen readers. */}
      <ul className="sr-only" aria-label="Cases shown">
        {inView.map((c) => <li key={c.id}><button type="button" onFocus={() => setPicked(c.id)} onClick={() => openCase(c)}>{whenText(c)}, {c.surgeon}, {c.procedure}, {c.facility}{c.fastTracking ? ', fast tracked' : isAddOn(c) ? ', add on' : ''}{c.reconciled ? ', reconciled' : ''}</button></li>)}
        {zoom === 'months' && !answer && countBy(cases, (c) => c.date.slice(0, 7)).sort((a, b) => a.name.localeCompare(b.name)).map((m) => { const t = tally(m.cases, today); return <li key={m.name}>{fromKey(`${m.name}-01`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}: {t.fastTracked} fast tracked, {t.addOns} added on, {t.cases} in all</li> })}
      </ul>

      <div className="key" aria-hidden>
        {kinds.has('other') && <span><i className="other" />Planned</span>}
        {kinds.has('fast') && <span><i />Fast tracked</span>}
        {kinds.has('late') && <span><i className="late" />Waiting on Salesforce</span>}
        {kinds.has('done') && <span><i className="full" />Fast tracked and done</span>}
        {(kinds.has('add') || answer?.ahead) && <span><i className="add full" />Added on</span>}
      </div>

      {picked && planner.cases[picked] && !answer && <CaseCard key={picked} item={planner.cases[picked]} at={field.current?.boxOf(picked) ?? null} wide={wide} onClose={() => setPicked(null)} />}

      <div className="dock">
        <div className="zoom" role="group" aria-label="Zoom" style={{ '--at': ZOOMS.findIndex((z) => z.id === zoom) } as React.CSSProperties}>
          <i />{ZOOMS.map((z) => <button key={z.id} type="button" aria-pressed={z.id === zoom} onClick={() => zoomTo(z.id, z.id !== 'months' && !week.includes(today) ? undefined : z.id === 'day' && zoom === 'week' && date < today ? today : undefined)}>{z.name}</button>)}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); send(draft) }} onFocus={() => setTyping(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setTyping(false) }}>
          <input ref={input} value={draft} onChange={(e) => setDraft(e.target.value)} enterKeyHint="send" autoComplete="off" placeholder={turn && !turn.busy ? 'Ask a follow-up' : 'Ask, or type a case to add'} aria-label="Ask, or type a case to add" />
          {draft.trim() ? <button type="submit" className="solid icon" aria-label="Send"><ArrowUp /></button>
            : <button type="button" className="icon" aria-label="Add a case" title="Add a case" onClick={() => { input.current?.blur(); setTyping(false); openCase({ ...blankCase(date >= today || zoom === 'day' ? date : today), facility }, true) }}><Plus /></button>}
          {typing && !draft.trim() && (
            <div className="tips">
              {QUICK.map((q) => <button key={q.id} type="button" onPointerDown={(e) => e.preventDefault()} onClick={() => { input.current?.blur(); setTyping(false); runQuick(q.id) }}>{q.question}</button>)}
              {example && <p>To add a case, type it like “{shortNames([example.surgeon]).get(example.surgeon)} {example.procedure.toLowerCase()} Thursday 9:15”</p>}
            </div>
          )}
        </form>
      </div>
      <input ref={files} type="file" accept="image/*" multiple hidden onChange={(e) => { calm(); addFiles(e.target.files!); e.target.value = '' }} />

      {explaining && (
        <Sheet title="Update from Salesforce" onClose={() => setExplaining(false)}
          footer={<button type="button" className="button primary" onClick={choose}>{isDemo ? 'Try it with sample screenshots' : sync.email ? 'Choose screenshots' : 'Sign in to start'}</button>}>
          <div className="explain">
            <p>Take screenshots of your Salesforce lists and choose them here, as many as you like. The app reads every row and compares it with your planner.</p>
            <ul className="status">
              <li><i className="full" /><span><b>You fast tracked it</b>That case is marked reconciled.</span></li>
              <li><i className="add full" /><span><b>It happened, but was never in your planner</b>It comes in as an add on.</span></li>
              <li><Check /><span><b>It is already in your planner</b>No second copy is made.</span></li>
              <li><CircleQuestionMark /><span><b>The app is not sure</b>It asks you.</span></li>
            </ul>
            <p>Nothing changes until you press Apply, and you can undo it.</p>
            <p><b>Which lists to use:</b> Procedures or Auto Reconciled Cases for what happened. Scheduled Procedures for what you fast tracked.</p>
          </div>
        </Sheet>
      )}

      {list && (
        <Sheet title={list.title} onClose={() => setList(null)}>
          <ul className="group">{list.cases.slice().sort((a, b) => b.date.localeCompare(a.date) || byTime(a, b)).slice(0, 400).map((c) => planner.cases[c.id] && <CaseRow key={c.id} item={planner.cases[c.id]} showDate={formatDay(c.date)} showFacility />)}</ul>
        </Sheet>
      )}
    </div>
  )
}

/** A sample screenshot has no picture, so its rows stand in for one. */
const Rows = ({ upload }: { upload: { name: string; shot: { rows: { surgeon: string; procedure: string; date: string }[] } | null } }) => (
  <div className="rows"><b>{upload.name}</b>{upload.shot?.rows.slice(0, 9).map((r, i) => <span key={i}><span>{r.surgeon}</span><span>{r.procedure}</span><span>{r.date}</span></span>)}</div>
)

function CaseCard({ item: c, at, wide, onClose }: { item: Case; at: { x: number; y: number; w: number; h: number } | null; wide: boolean; onClose: () => void }) {
  const { openCase } = useApp()
  const ref = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null)
  const today = todayKey()
  useLayoutEffect(() => {
    if (!wide || !at) return
    const { offsetWidth: w, offsetHeight: h } = ref.current!
    const right = at.x + at.w + 14
    setPlace({ left: Math.max(16, right + w > innerWidth - 16 ? at.x - w - 14 : right), top: Math.max(16, Math.min(innerHeight - h - 110, at.y - 10)) })
  }, [])
  const change = (values: Partial<Case>, message: string) => { update((p) => patchCase(p, c.id, values), message); onClose() }
  const status = c.reconciled ? (c.fastTracking ? 'Fast tracked and done' : isAddOn(c) ? 'Added on, done' : 'Done, not fast tracked') : c.fastTracking ? (c.date < today ? 'Fast tracked, waiting on Salesforce' : 'Fast tracked') : isAddOn(c) ? 'Added on, not finished yet' : 'Planned, not fast tracked yet'
  const kind = c.fastTracking ? '' : isAddOn(c) ? 'add' : 'other'
  return (
    <div ref={ref} className="case-card" role="dialog" aria-label={`${c.surgeon}, ${c.procedure}`} style={place ?? undefined}>
      <button type="button" className="icon close" aria-label="Close" onClick={onClose}><X /></button>
      <h2>{c.surgeon || 'No surgeon'}</h2>
      <p>{c.procedure || 'No procedure'}</p>
      <p>{c.facility}, {whenText(c)}</p>
      {c.notes && <p className="note">{c.notes}</p>}
      <p className="status"><i className={`${kind}${c.reconciled ? ' full' : c.fastTracking && c.date < today ? ' late' : ''}`} />{status}{c.growth && ', growth'}</p>
      <div className="card-acts">
        {!c.reconciled && !c.fastTracking && !isAddOn(c) && <button type="button" className="solid" onClick={() => change({ fastTracking: true }, 'Marked as fast tracked')}>Fast tracked</button>}
        {!c.reconciled && c.date <= today && <button type="button" className={c.fastTracking ? 'solid' : 'soft'} onClick={() => change({ reconciled: true }, 'Reconciled')}>It happened</button>}
        {!c.reconciled && <button type="button" className="soft" onClick={() => { update((p) => cancelCases(p, [c.id]), 'Moved to Cancelled F/U'); onClose() }}>{c.date <= today ? "It didn't" : 'Cancelled'}</button>}
        <button type="button" className="soft" onClick={() => { onClose(); openCase(c) }}>Edit</button>
      </div>
    </div>
  )
}
