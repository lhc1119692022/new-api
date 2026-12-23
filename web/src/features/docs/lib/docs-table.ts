import type { DocsTable } from '../data/docs-data'

export type DocsTableColumnClass =
  | ''
  | 'docs-col-compact'
  | 'docs-col-nowrap-desktop'
  | 'docs-col-label'

const FULLWIDTH_CHAR_RE =
  /[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef\u3000-\u303f]/

function measureCellVisualUnits(text: string): number {
  let units = 0
  for (const ch of text.trim()) {
    units += FULLWIDTH_CHAR_RE.test(ch) ? 1 : 0.58
  }
  return units
}

export function getDocsTableColumnClasses(
  table: DocsTable
): DocsTableColumnClass[] {
  const colCount = table.headers.length
  if (colCount <= 1) {
    return table.headers.map(() => '')
  }

  const maxUnits = table.headers.map((header, ci) =>
    Math.max(
      measureCellVisualUnits(header),
      ...table.rows.map((row) => measureCellVisualUnits(row[ci] ?? ''))
    )
  )

  let nowrapLimit = 14
  let budget = 24
  if (colCount === 2) {
    nowrapLimit = 18
    budget = 18
  } else if (colCount >= 4) {
    nowrapLimit = 8.5
    budget = 17
  }

  const classes: DocsTableColumnClass[] = table.headers.map(() => '')
  const candidates = maxUnits
    .map((units, ci) => ({ ci, units }))
    .filter(({ ci, units }) => ci < colCount - 1 && units <= nowrapLimit)
    .sort((left, right) => left.units - right.units)

  let usedUnits = 0
  for (const candidate of candidates) {
    if (usedUnits + candidate.units > budget) {
      continue
    }
    classes[candidate.ci] =
      candidate.units <= 8.5 ? 'docs-col-compact' : 'docs-col-nowrap-desktop'
    usedUnits += candidate.units
  }

  for (let ci = 0; ci < colCount; ci += 1) {
    if (classes[ci]) {
      continue
    }
    if (ci === 0 && maxUnits[ci] <= 18) {
      classes[ci] = 'docs-col-label'
    } else if (ci === colCount - 1 && colCount >= 4 && maxUnits[ci] <= 14) {
      classes[ci] = 'docs-col-label'
    }
  }

  return classes
}
