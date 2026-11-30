import { describe, expect, it } from 'vitest'
import { assignMonths } from './months'
import { matchingSubsets, splitCandidates, splitOperation, splitSuggestions, unsplitOperation } from './split'
import { emptyDataFile, type DataFile, type Operation } from './types'

const op = (id: string, date: string, amountCents: number, extra: Partial<Operation> = {}): Operation => ({
  id,
  date,
  valueDate: date,
  label: id,
  amountCents,
  seq: 0,
  ...extra,
})
const temp = (id: string, date: string, amountCents: number, extra: Partial<Operation> = {}) =>
  op(id, date, amountCents, { temporary: true, ...extra })

const ids = (ops: Operation[]) => ops.map((o) => o.id)

const data = (operations: Operation[]): DataFile => ({ ...emptyDataFile(), operations, nextSeq: operations.length })

describe('splitOperation', () => {
  const bank = op('bank', '2026-10-10', -6000, { seq: 5, description: 'Amazon', monthStart: '2026-11' })
  const base = data([
    temp('t1', '2026-10-01', -2500, { description: 'Livre', categoryId: 'books' }),
    bank,
    temp('t2', '2026-10-02', -1500),
  ])

  it('replaces the bank operation with parts taking over the temporary ones', () => {
    const next = splitOperation(base, 'bank', [
      { amountCents: -2500, temporaryId: 't1' },
      { amountCents: -1500, temporaryId: 't2' },
      { amountCents: -2000, description: 'Frais', categoryId: 'misc' },
    ])
    expect(ids(next.operations)).toEqual(['bank#1', 'bank#2', 'bank#3'])
    expect(next.operations[0]).toMatchObject({ amountCents: -2500, description: 'Livre', categoryId: 'books', monthStart: '2026-11' })
    expect(next.operations[1]).toMatchObject({ amountCents: -1500, description: 't2', categoryId: undefined, monthStart: undefined })
    expect(next.operations[2]).toMatchObject({ amountCents: -2000, description: 'Frais', categoryId: 'misc' })
    expect(next.operations.every((o) => o.splitFrom === 'bank' && o.seq === 5 && o.label === 'bank' && !o.temporary)).toBe(true)
    expect(next.ignoredIds).toEqual(['bank'])
  })

  it('gives the first part what was set on the bank operation when it has nothing of its own', () => {
    const next = splitOperation(base, 'bank', [{ amountCents: -1000 }, { amountCents: -5000 }])
    expect(next.operations[1]).toMatchObject({ description: 'Amazon', monthStart: '2026-11' })
    expect(next.operations[2].description).toBeUndefined()
  })

  it('refuses parts that do not add up, or of the wrong sign', () => {
    expect(splitOperation(base, 'bank', [{ amountCents: -1000 }, { amountCents: -4000 }])).toBe(base)
    expect(splitOperation(base, 'bank', [{ amountCents: -7000 }, { amountCents: 1000 }])).toBe(base)
    expect(splitOperation(base, 'bank', [{ amountCents: -6000 }])).toBe(base)
  })

  it('refuses a temporary operation used twice or one that is not temporary', () => {
    const twice = [{ amountCents: -3000, temporaryId: 't1' }, { amountCents: -3000, temporaryId: 't1' }]
    expect(splitOperation(base, 'bank', twice)).toBe(base)
    const real = data([...base.operations, op('other', '2026-10-01', -3000)])
    expect(splitOperation(real, 'bank', [{ amountCents: -3000, temporaryId: 'other' }, { amountCents: -3000 }])).toBe(real)
  })

  it('splits neither a temporary operation nor a part', () => {
    expect(splitOperation(base, 't1', [{ amountCents: -1000 }, { amountCents: -1500 }])).toBe(base)
    const split = splitOperation(base, 'bank', [{ amountCents: -1000 }, { amountCents: -5000 }])
    expect(splitOperation(split, 'bank#2', [{ amountCents: -1000 }, { amountCents: -4000 }])).toBe(split)
  })

  it('keeps parts in a stable order whatever order they are loaded in', () => {
    const split = splitOperation(data([bank]), 'bank', [{ amountCents: -1000 }, { amountCents: -5000 }])
    const flagged = { ...split, operations: [...split.operations].reverse() }
    expect(assignMonths(flagged.operations)).toEqual(assignMonths(split.operations))
  })
})

describe('unsplitOperation', () => {
  it('puts the bank operation back together, from its first part', () => {
    const bank = op('bank', '2026-10-10', -6000, { seq: 5 })
    const before = data([op('a', '2026-10-01', -100), bank, temp('t1', '2026-10-01', -2500, { description: 'Livre', categoryId: 'books' })])
    const split = splitOperation(before, 'bank', [{ amountCents: -2500, temporaryId: 't1' }, { amountCents: -3500 }])
    const back = unsplitOperation(split, 'bank')
    expect(ids(back.operations)).toEqual(['a', 'bank'])
    expect(back.operations[1]).toMatchObject({ amountCents: -6000, seq: 5, description: 'Livre', categoryId: 'books' })
    expect(back.operations[1]).not.toHaveProperty('splitFrom')
    expect(back.ignoredIds).toEqual([])
  })
})

describe('split matching', () => {
  const bank = op('bank', '2026-10-20', -6000)

  it('offers temporary operations of the same sign, smaller, dated around the bank operation, closest first', () => {
    const operations = [
      temp('far', '2026-09-01', -1000),
      temp('near', '2026-10-18', -1000),
      temp('mid', '2026-10-05', -1000),
      temp('after', '2026-10-24', -1000),
      temp('tooLate', '2026-10-30', -1000),
      temp('credit', '2026-10-19', 1000),
      temp('whole', '2026-10-19', -6000),
      op('real', '2026-10-19', -1000),
    ]
    expect(ids(splitCandidates(operations, bank))).toEqual(['near', 'after', 'mid'])
  })

  it('finds the sets adding up exactly, closest dates first', () => {
    const candidates = [
      temp('a', '2026-10-19', -2000),
      temp('b', '2026-10-18', -4000),
      temp('c', '2026-10-01', -4000),
      temp('d', '2026-10-01', -1500),
    ]
    expect(matchingSubsets(candidates, bank).map(ids)).toEqual([
      ['b', 'a'],
      ['c', 'a'],
    ])
  })

  it('finds nothing when no set adds up', () => {
    expect(matchingSubsets([temp('a', '2026-10-19', -2000), temp('b', '2026-10-19', -3000)], bank)).toEqual([])
  })

  it('suggests uncategorised bank operations matched by temporary ones', () => {
    const operations = [
      bank,
      op('categorised', '2026-10-20', -3000, { categoryId: 'c' }),
      temp('a', '2026-10-19', -2000),
      temp('b', '2026-10-18', -4000),
      temp('c', '2026-10-18', -1000),
    ]
    expect(splitSuggestions(operations).map((s) => [s.real.id, ids(s.temporaries)])).toEqual([['bank', ['b', 'a']]])
  })
})
