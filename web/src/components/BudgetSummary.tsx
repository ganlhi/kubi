import { useState } from 'react'
import { createPortal } from 'react-dom'
import { baseBudgetFor, budgetFor, hasMonthBudget, openingBalanceFrom, type BudgetStatus, type MonthSummary } from '@kubi/domain/budgets'
import { monthLabel } from '@kubi/domain/months'
import type { Category, MonthKey } from '@kubi/domain/types'
import { useKubi } from '../state/store'
import { Modal, StatusBadge } from './ui'
import { barClass, btn, formatCents, formatRatio, input, parseEuros, parseSignedEuros } from './format'

function Gauge({ label, color, spent, budget, ratio, status, budgetNote, editTitle = 'Modifier le budget de ce mois', onEditBudget }: {
  label: string
  color?: string
  spent: number
  budget: number
  ratio: number
  status: BudgetStatus
  budgetNote?: string
  editTitle?: string
  onEditBudget?: () => void
}) {
  const budgetText = formatCents(budget)
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 text-sm">
        {color && <span className="w-3 h-3 rounded-full shrink-0" style={{ background: color }} />}
        <span className="font-medium flex-1 truncate">{label}</span>
        <StatusBadge status={status} />
      </div>
      <div className="h-2 rounded-full bg-stone-200 overflow-hidden">
        <div className={`h-full ${barClass[status]}`} style={{ width: `${Math.min(100, Number.isFinite(ratio) ? ratio * 100 : 100)}%` }} />
      </div>
      <div className="flex justify-between text-xs text-stone-500">
        <span>
          {formatCents(spent)} /{' '}
          {onEditBudget ? (
            <button className="underline decoration-dotted hover:text-stone-800 cursor-pointer" title={editTitle} onClick={onEditBudget}>
              {budgetText}
            </button>
          ) : (
            budgetText
          )}
          {budgetNote && ` (${budgetNote})`}
        </span>
        <span>{formatRatio(ratio)}</span>
      </div>
    </div>
  )
}

/** `bare` drops the card and its title, for the phone's summary sheet. */
export function BudgetSummary({ summary, categories, readOnly, bare = false }: {
  summary: MonthSummary
  categories: Category[]
  readOnly: boolean
  bare?: boolean
}) {
  // The category whose budget for this month is being edited, or 'pick' to choose one first.
  const [editing, setEditing] = useState<Category | 'pick' | null>(null)
  const [adjusting, setAdjusting] = useState(false)
  const opening = summary.openingBalanceCents
  const expenses = categories.filter((c) => c.kind === 'expense')
  return (
    <div
      className={
        bare
          ? 'flex flex-col gap-4'
          : 'bg-white rounded-lg shadow-sm p-4 flex flex-col gap-4 lg:max-h-[calc(100svh-var(--header-h,0px)-2rem)] lg:overflow-y-auto'
      }
    >
      {!bare && <h2 className="font-semibold">Synthèse</h2>}
      <Gauge
        label="Budget total"
        spent={summary.totalSpentCents}
        budget={summary.totalBudgetCents}
        ratio={summary.totalRatio}
        status={summary.totalStatus}
        editTitle="Ajuster au solde réel du compte"
        onEditBudget={readOnly ? undefined : () => setAdjusting(true)}
      />
      {(opening !== undefined || !readOnly) && (
        <div className="flex items-center justify-between gap-2 -mt-3 text-xs text-stone-500">
          {opening !== undefined && <span>Dont solde de départ : {formatSigned(opening)}</span>}
          {!readOnly && (
            <button className={`${btn.plain} !px-0`} onClick={() => setAdjusting(true)}>
              {opening === undefined ? 'Ajuster au solde réel du compte' : 'Modifier'}
            </button>
          )}
        </div>
      )}
      {summary.lines.map((l) => (
        <Gauge
          key={l.category.id}
          label={l.category.name}
          color={l.category.color}
          spent={l.spentCents}
          budget={l.budgetCents}
          ratio={l.ratio}
          status={l.status}
          budgetNote={hasMonthBudget(l.category, summary.month) ? 'ce mois-ci' : undefined}
          onEditBudget={readOnly ? undefined : () => setEditing(l.category)}
        />
      ))}
      {!readOnly && expenses.length > 0 && (
        <button className={`${btn.plain} self-start !px-0`} onClick={() => setEditing('pick')}>
          Ajuster un budget pour ce mois
        </button>
      )}
      <div className="flex justify-between text-sm border-t border-stone-100 pt-3">
        <span>Renflouage</span>
        <span className="font-medium">{formatCents(summary.refloatCents)}</span>
      </div>
      {summary.uncategorizedCount > 0 && (
        <p className="text-sm text-orange-700">
          {summary.uncategorizedCount} opération{summary.uncategorizedCount > 1 ? 's' : ''} non catégorisée
          {summary.uncategorizedCount > 1 ? 's' : ''}
        </p>
      )}
      {/* Portalled: the sticky summary column is a stacking context the list would paint over. */}
      {editing &&
        createPortal(
          <MonthBudgetDialog
            initial={editing === 'pick' ? expenses[0] : editing}
            choices={editing === 'pick' ? expenses : null}
            month={summary.month}
            onClose={() => setEditing(null)}
          />,
          document.body,
        )}
      {adjusting && createPortal(<RealBalanceDialog summary={summary} onClose={() => setAdjusting(false)} />, document.body)}
    </div>
  )
}

/** Declare what the account really holds: the gap with the month's operations is what it held at the start. */
function RealBalanceDialog({ summary, onClose }: { summary: MonthSummary; onClose: () => void }) {
  const mutate = useKubi((s) => s.mutate)
  const { month, openingBalanceCents: current, bankMovementCents } = summary
  const computed = (current ?? 0) + bankMovementCents
  const [amount, setAmount] = useState(() => (current === undefined ? '' : eurosText(computed)))

  const real = parseSignedEuros(amount)
  const opening = real === null ? null : openingBalanceFrom(real, summary)
  const save = (amountCents: number | null) => {
    mutate({ type: 'setOpeningBalance', month, amountCents })
    onClose()
  }

  return (
    <Modal title={`Solde réel · ${monthLabel(month)}`} onClose={onClose}>
      <p className="text-sm text-stone-600">
        Indiquez le solde du compte après la dernière opération importée de ce mois. L’écart avec le solde calculé est ce que le
        compte contenait au début du mois : il est ajouté au budget total.
      </p>
      <div className="flex justify-between text-sm">
        <span>Solde calculé (hors opérations temporaires)</span>
        <span className="font-medium">{formatCents(computed)}</span>
      </div>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (opening !== null) save(opening)
        }}
      >
        <label className="text-sm">
          Solde réel (€, négatif si à découvert)
          {/* No `inputMode="decimal"`: the iPhone's decimal pad has no minus sign. */}
          <input className={`${input} mt-1`} value={amount} onChange={(e) => setAmount(e.target.value)} onFocus={(e) => e.target.select()} autoFocus />
        </label>
        {amount.trim() !== '' && real === null && <p className="text-xs text-red-600">Montant invalide.</p>}
        {opening !== null && (
          <dl className="text-sm grid grid-cols-[1fr_auto] gap-y-1 bg-stone-50 rounded-lg px-3 py-2">
            <dt>Solde au début du mois</dt>
            <dd className="text-right">{formatSigned(opening)}</dd>
            <dt className="font-medium">Budget total ajusté</dt>
            <dd className="text-right font-medium">{formatCents(summary.totalBudgetCents - (current ?? 0) + opening)}</dd>
          </dl>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {current !== undefined && (
            <button type="button" className={`${btn.secondary} mr-auto`} onClick={() => save(null)}>
              Retirer l’ajustement
            </button>
          )}
          <button type="button" className={btn.plain} onClick={onClose}>
            Annuler
          </button>
          <button type="submit" className={btn.primary} disabled={opening === null}>
            Enregistrer
          </button>
        </div>
      </form>
    </Modal>
  )
}

/** Set a category's cap for one month only; `choices` lets the user pick the category. */
function MonthBudgetDialog({ initial, choices, month, onClose }: {
  initial: Category
  choices: Category[] | null
  month: MonthKey
  onClose: () => void
}) {
  const mutate = useKubi((s) => s.mutate)
  const [category, setCategory] = useState(initial)
  const [amount, setAmount] = useState(() => eurosText(budgetFor(initial, month)))

  const usual = baseBudgetFor(category, month)
  const overridden = hasMonthBudget(category, month)
  const amountCents = amount.trim() === '' ? null : parseEuros(amount)
  const invalid = amount.trim() !== '' && amountCents === null

  const pick = (id: string) => {
    const next = choices!.find((c) => c.id === id)!
    setCategory(next)
    setAmount(eurosText(budgetFor(next, month)))
  }
  const save = () => {
    mutate({ type: 'setMonthBudget', id: category.id, month, amountCents })
    onClose()
  }
  const reset = () => {
    mutate({ type: 'clearMonthBudget', id: category.id, month })
    onClose()
  }

  return (
    <Modal title={`Budget de ${monthLabel(month)}`} onClose={onClose}>
      {choices ? (
        <label className="text-sm">
          Catégorie
          <select className={`${input} mt-1`} value={category.id} onChange={(e) => pick(e.target.value)}>
            {choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="text-sm font-medium">{category.name}</p>
      )}
      <p className="text-sm text-stone-500">
        Budget habituel : {usual === null ? 'aucun' : formatCents(usual)}
      </p>
      <label className="text-sm">
        Budget pour ce mois seulement (€, vide = aucun)
        <input className={`${input} mt-1`} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" autoFocus />
      </label>
      {invalid && <p className="text-xs text-red-600">Montant invalide.</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {overridden && (
          <button className={`${btn.secondary} mr-auto`} onClick={reset}>
            Revenir au budget habituel
          </button>
        )}
        <button className={btn.plain} onClick={onClose}>
          Annuler
        </button>
        <button className={btn.primary} disabled={invalid} onClick={save}>
          Enregistrer
        </button>
      </div>
    </Modal>
  )
}

const formatSigned = (cents: number): string => `${cents > 0 ? '+' : ''}${formatCents(cents)}`

const eurosText = (cents: number | null): string => (cents === null ? '' : String(cents / 100).replace('.', ','))
