/**
 * Shared classes for elements that don't come from @/components/ui: native
 * selects/inputs and plain links get the same visible focus ring as the kit.
 */
export const controlClass =
  'rounded-md border border-input bg-background text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'

export const focusRing = 'rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** Long unbroken user text (ids, URLs) must wrap instead of widening the page on phones. */
export const wrapAnywhere = '[overflow-wrap:anywhere]'
