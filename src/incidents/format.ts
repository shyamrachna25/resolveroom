import type { IncidentStatus, Severity } from './model'

export const SEVERITY_LABEL: Record<Severity, string> = { SEV1: 'SEV-1', SEV2: 'SEV-2', SEV3: 'SEV-3' }

export const SEVERITY_VARIANT: Record<Severity, 'destructive' | 'warning' | 'info'> = {
  SEV1: 'destructive',
  SEV2: 'warning',
  SEV3: 'info',
}

export const STATUS_VARIANT: Record<IncidentStatus, 'warning' | 'info' | 'success'> = {
  investigating: 'warning',
  mitigated: 'info',
  resolved: 'success',
}

export function formatTime(iso: string | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString()
}
