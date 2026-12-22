import { hiddenKey, procedureRoster } from '../planner'
import type { Planner } from '../types'
import { aliasKey, words } from './names'

/** Shorthand people type, spelled the way Salesforce does. */
const EXPAND: Record<string, string> = {
  chole: 'cholecystectomy', lap: 'laparoscopic', hyst: 'hysterectomy', tlh: 'hysterectomy', rtlh: 'hysterectomy', ralh: 'hysterectomy',
  ralp: 'prostatectomy', rarp: 'prostatectomy', prostate: 'prostatectomy', neph: 'nephrectomy', rih: 'right inguinal hernia',
  lih: 'left inguinal hernia', bih: 'bilateral inguinal hernia', ing: 'inguinal', vent: 'ventral', umb: 'umbilical', inc: 'incisional',
  lar: 'low anterior resection', apr: 'abdominoperineal resection', sleeve: 'sleeve gastrectomy', rygb: 'gastric bypass', bypass: 'gastric bypass',
  paraesophageal: 'hiatal', peh: 'hiatal hernia', nissen: 'fundoplication', bso: 'salpingo oophorectomy', appy: 'appendectomy',
  append: 'appendectomy', myo: 'myomectomy', sacro: 'sacrocolpopexy', colpopexy: 'sacrocolpopexy', lobe: 'lobectomy', hernias: 'hernia',
  hartmann: 'colectomy', hartmanns: 'colectomy', colon: 'colectomy', hemicolectomy: 'colectomy', cystectomy: 'cystectomy', gallbladder: 'cholecystectomy', hiatus: 'hiatal',
}
/** Words that say how, not what. */
const FILLER = new Set(['the', 'and', 'with', 'without', 'of', 'for', 'a', 'procedure', 'case', 'robotic', 'robot', 'robotically', 'assisted', 'da', 'vinci',
  'davinci', 'laparoscopic', 'laparoscopy', 'repair', 'surgery', 'total', 'hernia', 'mesh', 'ipom', 'tapp', 'tep', 'etep', 'bilateral', 'unilateral', 'left', 'right', 'other', 'low'])
/** Naming two different words from one group means two different procedures. */
const EXCLUSIVE = [
  ['benign', 'malignant'], ['partial', 'radical', 'simple'], ['sleeve', 'bypass'], ['inguinal', 'ventral', 'hiatal', 'femoral', 'parastomal'],
  ['cholecystectomy', 'colectomy', 'hysterectomy', 'prostatectomy', 'nephrectomy', 'cystectomy', 'appendectomy', 'lobectomy', 'myomectomy', 'splenectomy', 'gastrectomy', 'thymectomy', 'adrenalectomy'],
]
/** Often swapped once the surgeon is inside, so they count as one procedure. */
const ABDOMINAL_WALL = ['ventral', 'umbilical', 'incisional']

const allWords = (value: string) => words(value).flatMap((word) => (EXPAND[word] ?? word).split(' '))
const family = (list: string[]) => list.map((word) => (ABDOMINAL_WALL.includes(word) ? 'ventral' : word))
const alike = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 5 && (a.startsWith(b) || b.startsWith(a)))

export const isAbdominalWallHernia = (value: string) => allWords(value).some((word) => ABDOMINAL_WALL.includes(word))

/** 0.85 and up: the same procedure. 0.5 to 0.84: similar. Below: different. */
export function procedureScore(left: string, right: string): number {
  const rawA = allWords(left)
  const rawB = allWords(right)
  if (!rawA.length || !rawB.length) return 0
  if (rawA.join(' ') === rawB.join(' ')) return 1

  const a = family(rawA)
  const b = family(rawB)
  let limit = 1
  for (const group of EXCLUSIVE) {
    const inA = group.filter((word) => a.includes(word))
    const inB = group.filter((word) => b.includes(word))
    if (inA.length && inB.length && !inA.some((word) => inB.includes(word))) return 0.2
  }
  // Left and right are the same kind of operation, but not the same case.
  if ((a.includes('left') && b.includes('right') && !a.includes('right')) || (a.includes('right') && b.includes('left') && !b.includes('right'))) limit = 0.7

  // Planned on one side and done on both, or the other way round. Worth asking,
  // because a surgeon can have one of each on the same day.
  const sides = (list: string[]) => (list.includes('bilateral') ? 2 : list.includes('unilateral') || list.includes('left') || list.includes('right') ? 1 : 0)
  if (sides(a) && sides(b) && sides(a) !== sides(b)) limit = Math.min(limit, 0.8)

  const coreA = [...new Set(a.filter((word) => !FILLER.has(word)))]
  const coreB = [...new Set(b.filter((word) => !FILLER.has(word)))]
  if (!coreA.length || !coreB.length) {
    const shared = a.filter((word) => b.includes(word)).length
    return shared ? 0.55 : 0
  }
  const shared = coreA.filter((word) => coreB.some((other) => alike(word, other))).length
  if (!shared) return 0
  const smaller = Math.min(coreA.length, coreB.length)
  const larger = Math.max(coreA.length, coreB.length)
  const score = shared === smaller ? (smaller === larger ? 0.95 : 0.88) : 0.5 + 0.3 * (shared / larger)
  return Math.min(limit, score)
}

export interface ProcedureMatch { name: string; how: 'same' | 'remembered' | 'matched' | 'new' | 'missing' }

/** The label to file a Salesforce procedure under, reusing the user's own wording. */
export function matchProcedure(planner: Planner, source: string, specialty: string, roster = procedureRoster(planner)): ProcedureMatch {
  const text = source.trim().replace(/\s+/g, ' ')
  if (!text) return { name: '', how: 'missing' }
  const remembered = planner.procedureAliases[aliasKey(text)]
  if (remembered && !planner.hiddenProcedures[hiddenKey(remembered)]) return { name: remembered, how: 'remembered' }
  const exact = roster.find((p) => hiddenKey(p.procedure) === hiddenKey(text))
  if (exact) return { name: exact.procedure, how: 'same' }

  const wanted = specialty.trim().toLowerCase().slice(0, 7)
  const best = roster
    .filter((p) => !wanted || p.specialty === 'Unassigned' || p.specialty.toLowerCase().startsWith(wanted))
    // Umbilical and ventral reconcile together but keep their own names.
    .filter((p) => !isAbdominalWallHernia(text) || ABDOMINAL_WALL.some((w) => allWords(text).includes(w) && allWords(p.procedure).includes(w)))
    .map((p) => ({ ...p, score: procedureScore(p.procedure, text) }))
    .filter((p) => p.score >= 0.95 || (p.score >= 0.88 && p.procedure.length < text.length))
    .sort((a, b) => b.score - a.score || b.count - a.count || a.procedure.length - b.procedure.length)[0]
  return best ? { name: best.procedure, how: 'matched' } : { name: text, how: 'new' }
}
