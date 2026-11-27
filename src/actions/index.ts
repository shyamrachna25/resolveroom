import type { ActionHandler } from 'deepspace/worker'
import type { Env } from '../../worker'
import { createSystemRecordTools } from '../server/incidents/system-tools'
import { buildIncidentActions } from './incidents'

export const actions: Record<string, ActionHandler<Env>> = {
  ...buildIncidentActions(createSystemRecordTools),
}
