import { compareOperations } from './months'
import type { DataFile, Operation } from './types'

/** One part of a split: a temporary operation it takes over, or an amount entered on the spot. */
export interface SplitPart {
  amountCents: number
  temporaryId?: string
  description?: string
  categoryId?: string
}

const partId = (id: string, index: number): string => `${id}#${index + 1}`

/**
 * Split a bank operation into parts adding up to its amount, such as one
 * payment for several orders. A part taking over a temporary operation gets its
 * description (or label) and category, and the temporary operation goes. The
 * bank operation is ignored for good, so no import brings it back; what was set
 * on it goes to the first part. Does nothing when the parts do not add up.
 */
export function splitOperation(data: DataFile, id: string, parts: SplitPart[]): DataFile {
  const target = data.operations.find((o) => o.id === id)
  if (!target || !isValidSplit(data.operations, target, parts)) return data
  const pieces = parts.map((part, i): Operation => {
    const temporary = data.operations.find((o) => o.id === part.temporaryId)
    const inherited = i === 0 ? target : undefined
    return {
      id: partId(id, i),
      date: target.date,
      valueDate: target.valueDate,
      label: target.label,
      amountCents: part.amountCents,
      // Where the bank operation stood: a month-change flag around it keeps its effect.
      seq: target.seq,
      description: part.description?.trim() || temporary?.description || temporary?.label || inherited?.description,
      categoryId: part.categoryId ?? temporary?.categoryId ?? inherited?.categoryId,
      monthOverride: target.monthOverride,
      monthStart: inherited?.monthStart ?? temporary?.monthStart,
      splitFrom: id,
    }
  })
  const takenOver = new Set(parts.map((p) => p.temporaryId))
  return {
    ...data,
    operations: data.operations.flatMap((o) => (o.id === id ? pieces : takenOver.has(o.id) ? [] : [o])),
    ignoredIds: [...data.ignoredIds, id],
  }
}

/** Two parts or more, each of the bank operation's sign, adding up to it, each temporary operation used once. */
function isValidSplit(operations: Operation[], target: Operation, parts: SplitPart[]): boolean {
  if (target.temporary || target.splitFrom || !Array.isArray(parts) || parts.length < 2) return false
  const sign = Math.sign(target.amountCents)
  const temporaryIds = parts.flatMap((p) => (p.temporaryId ? [p.temporaryId] : []))
  return (
    parts.every((p) => Number.isInteger(p.amountCents) && Math.sign(p.amountCents) === sign) &&
    parts.reduce((sum, p) => sum + p.amountCents, 0) === target.amountCents &&
    new Set(temporaryIds).size === temporaryIds.length &&
    temporaryIds.every((tid) => operations.some((o) => o.id === tid && o.temporary))
  )
}

/**
 * Put a split operation back together, with what was set on its first part.
 * The temporary operations its parts took over do not come back.
 */
export function unsplitOperation(data: DataFile, id: string): DataFile {
  const parts = data.operations.filter((o) => o.splitFrom === id).sort(compareOperations)
  const [first] = parts
  if (!first) return data
  const whole: Operation = {
    id,
    date: first.date,
    valueDate: first.valueDate,
    label: first.label,
    amountCents: parts.reduce((sum, p) => sum + p.amountCents, 0),
    seq: first.seq,
    description: first.description,
    categoryId: first.categoryId,
    monthOverride: first.monthOverride,
    monthStart: parts.find((p) => p.monthStart)?.monthStart,
  }
  return {
    ...data,
    operations: data.operations.flatMap((o) => (o === first ? [whole] : o.splitFrom === id ? [] : [o])),
    ignoredIds: data.ignoredIds.filter((x) => x !== id),
  }
}

const DAY_MS = 86_400_000
/** Temporary operations are entered when ordering: the bank may bill them weeks later, seldom before. */
const MAX_DAYS_BEFORE = 30
const MAX_DAYS_AFTER = 5

const daysBetween = (a: Operation, b: Operation): number => Math.abs(Date.parse(a.date) - Date.parse(b.date)) / DAY_MS

/** Temporary operations that may be part of `real`: same sign, smaller, dated around it; closest date first. */
export function splitCandidates(operations: Operation[], real: Operation): Operation[] {
  const billed = Date.parse(real.date)
  return operations
    .filter((o) => {
      const daysBefore = (billed - Date.parse(o.date)) / DAY_MS
      return (
        o.temporary &&
        Math.sign(o.amountCents) === Math.sign(real.amountCents) &&
        Math.abs(o.amountCents) < Math.abs(real.amountCents) &&
        daysBefore <= MAX_DAYS_BEFORE &&
        daysBefore >= -MAX_DAYS_AFTER
      )
    })
    .sort((a, b) => daysBetween(a, real) - daysBetween(b, real) || a.seq - b.seq)
}

const MAX_CANDIDATES = 25
const MAX_SOLUTIONS = 20
/** Bounds the search, so that many small amounts cannot freeze the page. */
const MAX_STEPS = 200_000

/**
 * The sets of two candidates or more adding up exactly to `real`, the ones
 * dated closest to it first. Only the closest candidates are searched: give
 * them closest first, as `splitCandidates` does.
 */
export function matchingSubsets(candidates: Operation[], real: Operation): Operation[][] {
  // Largest first, so that branches overshooting the target end early.
  const pool = candidates.slice(0, MAX_CANDIDATES).sort((a, b) => Math.abs(b.amountCents) - Math.abs(a.amountCents))
  const reachable = pool.map((_, i) => pool.slice(i).reduce((sum, o) => sum + Math.abs(o.amountCents), 0))
  const found: Operation[][] = []
  let steps = 0

  const search = (start: number, left: number, chosen: Operation[]): void => {
    if (left === 0) {
      if (chosen.length >= 2) found.push(chosen)
      return
    }
    for (let i = start; i < pool.length && reachable[i] >= left; i++) {
      if (found.length >= MAX_SOLUTIONS || ++steps > MAX_STEPS) return
      const amount = Math.abs(pool[i].amountCents)
      if (amount <= left) search(i + 1, left - amount, [...chosen, pool[i]])
    }
  }
  search(0, Math.abs(real.amountCents), [])

  const spread = (subset: Operation[]) => subset.reduce((sum, o) => sum + daysBetween(o, real), 0)
  return found.sort((a, b) => spread(a) - spread(b))
}

export interface SplitSuggestion {
  real: Operation
  temporaries: Operation[]
}

/** Uncategorised bank operations that two temporary operations or more add up to exactly, oldest first. */
export function splitSuggestions(operations: Operation[]): SplitSuggestion[] {
  if (!operations.some((o) => o.temporary)) return []
  return operations
    .filter((o) => !o.temporary && !o.splitFrom && !o.categoryId)
    .sort(compareOperations)
    .flatMap((real) => {
      const [best] = matchingSubsets(splitCandidates(operations, real), real)
      return best ? [{ real, temporaries: best }] : []
    })
}
