import { useConnectionState } from '../hooks'

/**
 * Shown while the records socket is down. Reads keep showing the last data
 * received; writes go through HTTP actions and report their own errors.
 */
export function ConnectionBanner() {
  const state = useConnectionState()
  if (state === 'connected') return null
  return (
    <p
      role="status"
      data-testid="connection-banner"
      className="mb-4 rounded-md border border-border bg-card px-3 py-2 text-sm text-muted-foreground"
    >
      {state === 'connecting'
        ? 'Connecting to live updates…'
        : 'Live updates are disconnected. Reconnecting… What you see may be out of date.'}
    </p>
  )
}
