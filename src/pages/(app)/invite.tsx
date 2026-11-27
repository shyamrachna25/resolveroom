/**
 * Invitation redemption. The token arrives in the URL fragment (never sent to
 * any server in a request line, Referer or access log). It is moved into
 * sessionStorage immediately and scrubbed from the address bar, so it
 * survives a sign-in round-trip but isn't left in history.
 *
 * Joining is an explicit click — opening a link alone never changes access.
 */

import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AuthOverlay, useAuth } from 'deepspace'
import { Button } from '@/components/ui'
import { callAction, pendingInvite } from '../../incidents/api'

function takeTokenFromUrl(): string | null {
  const fragment = window.location.hash.replace(/^#/, '')
  if (!fragment) return null
  window.history.replaceState(null, '', window.location.pathname)
  return fragment
}

export default function InvitePage() {
  const { isSignedIn } = useAuth()
  const navigate = useNavigate()
  const [token, setToken] = useState<string | null>(null)
  const [showAuth, setShowAuth] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const fromUrl = takeTokenFromUrl()
    if (fromUrl) pendingInvite.set(fromUrl)
    setToken(fromUrl ?? pendingInvite.get())
  }, [])

  async function join() {
    if (!token || busy) return
    setBusy(true)
    setError(null)
    const res = await callAction<{ incidentId: string; alreadyMember: boolean }>('redeem-invite', { token })
    setBusy(false)
    if (!res.ok) {
      // A definitive refusal makes the stored token useless; a network error doesn't.
      if (res.code !== 'network' && res.code !== 'unauthenticated' && res.code !== 'storage_error') pendingInvite.clear()
      setError(res.error)
      return
    }
    pendingInvite.clear()
    // Navigating mounts fresh subscriptions, which re-run the server's
    // membership filter (see docs: the SDK may not push a resubscribe).
    navigate(`/incidents/${res.data.incidentId}`, { replace: true })
  }

  return (
    <div className="mx-auto max-w-md px-6 py-20 text-center">
      <h1 className="text-lg font-semibold">Incident invitation</h1>
      {!token ? (
        <p className="mt-3 text-sm text-muted-foreground" data-testid="invite-missing">
          No invitation found. Open the full link you were given.
        </p>
      ) : !isSignedIn ? (
        <>
          <p className="mt-3 text-sm text-muted-foreground">Sign in to join this incident as a responder.</p>
          <Button className="mt-6" onClick={() => setShowAuth(true)}>
            Sign in
          </Button>
          {showAuth && <AuthOverlay onClose={() => setShowAuth(false)} />}
        </>
      ) : (
        <>
          <p className="mt-3 text-sm text-muted-foreground">You have been invited to join an incident as a responder.</p>
          <Button className="mt-6" onClick={join} disabled={busy || error !== null}>
            {busy ? 'Joining…' : 'Join incident'}
          </Button>
        </>
      )}
      {error && (
        <p role="alert" className="mt-4 text-sm text-destructive" data-testid="invite-error">
          {error}
        </p>
      )}
      <Link to="/home" className="mt-6 block text-sm underline underline-offset-4">
        Back to incidents
      </Link>
    </div>
  )
}
