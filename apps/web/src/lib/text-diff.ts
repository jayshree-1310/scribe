/**
 * What changed between two versions of a chapter.
 *
 * Paragraphs are matched first and words only inside the ones that differ, so
 * a one-word fix marks one word while a chapter-long comparison stays cheap.
 */

export interface DiffPart {
  kind: 'same' | 'added' | 'removed'
  text: string
}

/**
 * The most cells a comparison table may have. Past it the differing middle is
 * shown as replaced whole, rather than freezing the tab.
 */
const MAX_CELLS = 2_000_000

function push(parts: DiffPart[], kind: DiffPart['kind'], text: string) {
  if (text.length === 0) return
  const last = parts.at(-1)
  if (last?.kind === kind) last.text += text
  else parts.push({ kind, text })
}

/** Longest-common-subsequence diff of two token lists. Joining either side gives its text back. */
function diffTokens(before: string[], after: string[]): DiffPart[] {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1

  let endBefore = before.length
  let endAfter = after.length
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore -= 1
    endAfter -= 1
  }

  const a = before.slice(start, endBefore)
  const b = after.slice(start, endAfter)
  const parts: DiffPart[] = []
  push(parts, 'same', before.slice(0, start).join(''))

  if (a.length === 0 || b.length === 0 || a.length * b.length > MAX_CELLS) {
    push(parts, 'removed', a.join(''))
    push(parts, 'added', b.join(''))
  } else {
    // common[i * width + j]: the longest match between a[i..] and b[j..].
    const width = b.length + 1
    const common = new Uint32Array((a.length + 1) * width)
    for (let i = a.length - 1; i >= 0; i -= 1) {
      for (let j = b.length - 1; j >= 0; j -= 1) {
        common[i * width + j] =
          a[i] === b[j]
            ? common[(i + 1) * width + j + 1]! + 1
            : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!)
      }
    }

    let i = 0
    let j = 0
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        push(parts, 'same', a[i]!)
        i += 1
        j += 1
      } else if (common[(i + 1) * width + j]! >= common[i * width + j + 1]!) {
        push(parts, 'removed', a[i]!)
        i += 1
      } else {
        push(parts, 'added', b[j]!)
        j += 1
      }
    }
    push(parts, 'removed', a.slice(i).join(''))
    push(parts, 'added', b.slice(j).join(''))
  }

  push(parts, 'same', before.slice(endBefore).join(''))
  return parts
}

/**
 * Joins replaced words that only a space keeps apart, so a rewritten sentence
 * reads as one phrase out and one phrase in rather than word by word.
 */
function joinPhrases(parts: DiffPart[]): DiffPart[] {
  const joined: DiffPart[] = []
  let removed = ''
  let added = ''

  const flush = () => {
    push(joined, 'removed', removed)
    push(joined, 'added', added)
    removed = ''
    added = ''
  }

  parts.forEach((part, index) => {
    const next = parts[index + 1]
    if (part.kind === 'removed') removed += part.text
    else if (part.kind === 'added') added += part.text
    else if (removed && added && next && /^[^\S\n]+$/.test(part.text)) {
      removed += part.text
      added += part.text
    } else {
      flush()
      push(joined, 'same', part.text)
    }
  })
  flush()

  return joined
}

const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? []
const words = (text: string) => text.match(/\s+|\S+/g) ?? []

/** The parts of `before` and `after`, in reading order. */
export function diffText(before: string, after: string): DiffPart[] {
  const byLine = diffTokens(lines(before), lines(after))
  const parts: DiffPart[] = []

  for (let index = 0; index < byLine.length; index += 1) {
    const part = byLine[index]!
    const next = byLine[index + 1]

    if (part.kind !== 'same' && next && next.kind !== 'same') {
      const removed = part.kind === 'removed' ? part : next
      const added = part.kind === 'removed' ? next : part
      for (const word of diffTokens(words(removed.text), words(added.text))) {
        push(parts, word.kind, word.text)
      }
      index += 1
    } else {
      push(parts, part.kind, part.text)
    }
  }

  return joinPhrases(parts)
}
