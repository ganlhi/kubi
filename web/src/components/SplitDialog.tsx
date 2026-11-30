import { useMemo, useState } from 'react'
import { compareOperations } from '@kubi/domain/months'
import { matchingSubsets, splitCandidates, type SplitPart, type SplitSuggestion } from '@kubi/domain/split'
import type { DataFile, Operation } from '@kubi/domain/types'
import { CategorySelect } from './CategorySelect'
import { DescriptionInput } from './DescriptionInput'
import { Modal } from './ui'
import { btn, formatCents, formatDate, input, parseEuros } from './format'

interface FreePart {
  key: string
  amount: string
  description: string
  categoryId?: string
}

const newFreePart = (amount = ''): FreePart => ({ key: crypto.randomUUID(), amount, description: '' })

const centsToText = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',')

interface Props {
  real: Operation
  data: DataFile
  descriptions: string[]
  readOnly: boolean
  onClose: () => void
  onSplit: (parts: SplitPart[]) => void
  /** Shown when walking through suggestions: moves on to the next one. */
  onSkip?: () => void
}

/**
 * Split a bank operation into parts: the temporary operations it pays for, and
 * parts entered here for the rest. Amounts are handled as magnitudes; the parts
 * take the sign of the bank operation.
 */
export function SplitDialog({ real, data, descriptions, readOnly, onClose, onSplit, onSkip }: Props) {
  const candidates = useMemo(() => splitCandidates(data.operations, real), [data.operations, real])
  const solutions = useMemo(() => matchingSubsets(candidates, real), [candidates, real])
  const [solutionIndex, setSolutionIndex] = useState(0)
  const [checked, setChecked] = useState(() => new Set(solutions[0]?.map((o) => o.id)))
  const [freeParts, setFreeParts] = useState<FreePart[]>(() => (solutions.length > 0 ? [] : [newFreePart()]))

  const sign = Math.sign(real.amountCents)
  const total = Math.abs(real.amountCents)
  const linked = candidates.filter((c) => checked.has(c.id))
  const freeCents = freeParts.map((p) => parseEuros(p.amount))
  const freePartsValid = freeCents.every((c) => c !== null && c > 0)
  const allocated = linked.reduce((sum, o) => sum + Math.abs(o.amountCents), 0) + freeCents.reduce<number>((sum, c) => sum + (c ?? 0), 0)
  const remaining = total - allocated
  const partCount = linked.length + freeParts.length
  const valid = freePartsValid && remaining === 0 && partCount >= 2

  const toggle = (id: string) =>
    setChecked((s) => {
      const next = new Set(s)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const showSolution = (index: number) => {
    setSolutionIndex(index)
    setChecked(new Set(solutions[index].map((o) => o.id)))
  }
  const updateFreePart = (key: string, patch: Partial<FreePart>) =>
    setFreeParts((parts) => parts.map((p) => (p.key === key ? { ...p, ...patch } : p)))

  const submit = () =>
    onSplit([
      ...linked.map((o): SplitPart => ({ amountCents: o.amountCents, temporaryId: o.id })),
      ...freeParts.map((p, i): SplitPart => ({
        amountCents: sign * freeCents[i]!,
        description: p.description.trim() || undefined,
        categoryId: p.categoryId,
      })),
    ])

  return (
    <Modal title="Diviser l’opération" onClose={onClose}>
      <div className="border border-stone-200 rounded-lg p-3">
        <div className="text-sm font-medium">{real.label}</div>
        <div className="text-xs text-stone-500">
          {formatDate(real.date)} · {formatCents(real.amountCents)}
          {real.description && ` · ${real.description}`}
        </div>
      </div>

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Opérations temporaires</h3>
        <p className="text-xs text-stone-600">{matchHint(candidates.length, solutions.length)}</p>
        {solutions.length > 1 && (
          <button className={`${btn.secondary} self-start`} onClick={() => showSolution((solutionIndex + 1) % solutions.length)}>
            Combinaison suivante ({solutionIndex + 1}/{solutions.length})
          </button>
        )}
        {candidates.map((o) => (
          <label key={o.id} className="flex items-center gap-3 border border-stone-200 rounded-lg px-3 py-2 cursor-pointer has-[:checked]:bg-emerald-50 has-[:checked]:border-emerald-300">
            <input type="checkbox" checked={checked.has(o.id)} onChange={() => toggle(o.id)} />
            <span className="flex-1 min-w-0">
              <span className="block text-sm truncate">{o.description ?? o.label}</span>
              <span className="block text-xs text-stone-500">{formatDate(o.date)}</span>
            </span>
            <span className="text-sm font-medium tabular-nums">{formatCents(o.amountCents)}</span>
          </label>
        ))}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Autres parts</h3>
        {freeParts.map((p, i) => (
          <div key={p.key} className="border border-stone-200 rounded-lg p-2 flex flex-col gap-2 *:!w-full">
            <div className="flex gap-2 items-center">
              <input
                className={input}
                value={p.amount}
                onChange={(e) => updateFreePart(p.key, { amount: e.target.value })}
                placeholder="Montant (€)"
                aria-label="Montant de la part"
                inputMode="decimal"
              />
              <button
                className={btn.plain}
                aria-label="Retirer la part"
                onClick={() => setFreeParts((parts) => parts.filter((x) => x.key !== p.key))}
              >
                ✕
              </button>
            </div>
            {p.amount && freeCents[i] === null && <span className="text-xs text-red-700">Montant invalide</span>}
            <DescriptionInput
              value={p.description}
              options={descriptions}
              disabled={false}
              onCommit={(description) => updateFreePart(p.key, { description })}
            />
            <CategorySelect
              categories={data.categories}
              value={p.categoryId}
              disabled={false}
              onChange={(categoryId) => updateFreePart(p.key, { categoryId })}
            />
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <button className={btn.secondary} onClick={() => setFreeParts((parts) => [...parts, newFreePart()])}>
            + Ajouter une part
          </button>
          {remaining > 0 && freePartsValid && (
            <button className={btn.secondary} onClick={() => setFreeParts((parts) => [...parts, newFreePart(centsToText(remaining))])}>
              Mettre le reste ({formatCents(sign * remaining)}) dans une part
            </button>
          )}
        </div>
      </section>

      <Gauge allocated={allocated} total={total} />

      <div className="flex flex-wrap justify-end gap-2">
        {onSkip && (
          <button className={`${btn.secondary} mr-auto`} onClick={onSkip}>
            Passer
          </button>
        )}
        <button className={btn.plain} onClick={onClose}>
          Annuler
        </button>
        <button className={btn.primary} disabled={readOnly || !valid} onClick={submit}>
          {partCount >= 2 ? `Diviser en ${partCount} parts` : 'Diviser'}
        </button>
      </div>
    </Modal>
  )
}

function matchHint(candidateCount: number, solutionCount: number): string {
  if (candidateCount === 0) return 'Aucune opération temporaire datée autour de celle-ci : répartissez le montant en parts ci-dessous.'
  if (solutionCount === 0) return 'Aucune combinaison ne tombe juste : cochez celles qui en font partie, et complétez avec d’autres parts.'
  if (solutionCount === 1) return 'Ces opérations temporaires tombent juste : elles sont cochées.'
  return `${solutionCount} combinaisons tombent juste : la plus proche en date est cochée.`
}

function Gauge({ allocated, total }: { allocated: number; total: number }) {
  const remaining = total - allocated
  const [tone, text] =
    remaining === 0
      ? ['emerald', 'Le compte est bon']
      : remaining > 0
        ? ['orange', `Reste ${formatCents(remaining)}`]
        : ['red', `Dépassement de ${formatCents(-remaining)}`]
  const bar = { emerald: 'bg-emerald-500', orange: 'bg-orange-500', red: 'bg-red-500' }[tone]
  const label = { emerald: 'text-emerald-800', orange: 'text-orange-800', red: 'text-red-700' }[tone]
  return (
    <div className="flex flex-col gap-1" aria-live="polite">
      <div className="flex justify-between text-sm">
        <span>
          Réparti {formatCents(allocated)} / {formatCents(total)}
        </span>
        <span className={`font-medium ${label}`}>{text}</span>
      </div>
      <div className="h-2 rounded-full bg-stone-200 overflow-hidden">
        <div className={`h-full ${bar}`} style={{ width: `${Math.min(allocated / total, 1) * 100}%` }} />
      </div>
    </div>
  )
}

/** Walks the suggested splits one at a time; suggestions follow the data, so a split drops the one it settles. */
export function SplitSuggestionsDialog({ suggestions, data, descriptions, readOnly, onClose, onSplit }: {
  suggestions: SplitSuggestion[]
  data: DataFile
  descriptions: string[]
  readOnly: boolean
  onClose: () => void
  onSplit: (real: Operation, parts: SplitPart[]) => void
}) {
  const [skipped, setSkipped] = useState<string[]>([])
  const current = suggestions.find((s) => !skipped.includes(s.real.id))

  if (!current) {
    return (
      <Modal title="Divisions possibles" onClose={onClose}>
        <p className="text-sm text-stone-600">Plus aucune division à examiner.</p>
        <div className="flex justify-end">
          <button className={btn.primary} onClick={onClose}>
            Fermer
          </button>
        </div>
      </Modal>
    )
  }
  return (
    <SplitDialog
      key={current.real.id}
      real={current.real}
      data={data}
      descriptions={descriptions}
      readOnly={readOnly}
      onClose={onClose}
      onSplit={(parts) => onSplit(current.real, parts)}
      onSkip={() => setSkipped((s) => [...s, current.real.id])}
    />
  )
}

/** « Part 2/3 » on each part of a split operation. */
export function PartBadge({ op, data }: { op: Operation; data: DataFile }) {
  if (!op.splitFrom) return null
  const parts = data.operations.filter((o) => o.splitFrom === op.splitFrom).sort(compareOperations)
  const total = parts.reduce((sum, o) => sum + o.amountCents, 0)
  return (
    <span
      className="text-xs font-medium text-sky-800 bg-sky-100 rounded px-1.5 py-0.5 mr-2"
      title={`Partie d’une opération de ${formatCents(total)} divisée`}
    >
      Part {parts.indexOf(op) + 1}/{parts.length}
    </span>
  )
}
