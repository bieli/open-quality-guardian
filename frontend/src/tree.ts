/**
 * Children of `parent` in a flat, possibly filtered list. At the top level (`parent === null`) every item whose
 * parent is not in the list counts as a root — its parent may be filtered out by a search or a configuration, or
 * live in another column — so nothing that matched silently disappears from a tree.
 */
export function childrenOf<T extends { id: string; parent_id: string | null }>(items: T[], parent: string | null): T[] {
  if (parent !== null) return items.filter((i) => i.parent_id === parent);
  const ids = new Set(items.map((i) => i.id));
  return items.filter((i) => !i.parent_id || !ids.has(i.parent_id));
}
