import { cardNameKey } from '@paper-pairings/shared/decklist'
import type { Catalog } from '@paper-pairings/shared/decklist-coverage'

export const MIN_QUERY_LENGTH = 2
const MAX_SUGGESTIONS = 20

// People skip apostrophes, so "urzas saga" must find Urza's Saga.
const searchKey = (name: string) => name.replaceAll("'", '')

// Card names for the decklist add bar, from the catalog the editor already
// holds, so typing makes no requests. Every word must appear somewhere in the
// name. Names that start with the query come first, then names with a word
// that does. An alias such as a front face or an accent-free spelling
// suggests the card it belongs to.
export function suggestCards(cards: Catalog['cards'], query: string) {
  const key = searchKey(cardNameKey(query))
  if (key.length < MIN_QUERY_LENGTH) return []
  const words = key.split(' ')
  const wordStart = ` ${words[0]}`
  const ranked = [new Set<string>(), new Set<string>(), new Set<string>()]
  for (const [nameKey, row] of cards) {
    const name = searchKey(nameKey)
    if (!words.every((word) => name.includes(word))) continue
    const rank = name.startsWith(key)
      ? 0
      : name.startsWith(words[0]) || name.includes(wordStart)
        ? 1
        : 2
    if (ranked[rank].size < MAX_SUGGESTIONS) ranked[rank].add(row[3] ?? row[0])
    // Nothing later can outrank a full list of the best matches.
    if (ranked[0].size === MAX_SUGGESTIONS) break
  }
  return [...new Set(ranked.flatMap((names) => [...names]))].slice(
    0,
    MAX_SUGGESTIONS,
  )
}
