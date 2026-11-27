import { USERS_COLUMNS, type CollectionSchema } from 'deepspace/schema'

export const usersSchema: CollectionSchema = {
  name: 'users',
  columns: [...USERS_COLUMNS],
  permissions: {
    viewer: { read: 'own', create: false, update: 'own', delete: false },
    member: { read: 'own', create: false, update: 'own', delete: false },
    admin: { read: true, create: false, update: true, delete: true },
  },
  // Roster = only the rows this read policy grants (your own; everything for
  // the app admin). The default 'public-identity' would show every signed-in
  // user the name and id of every other user of the app. Co-member names come
  // from team_members.displayName instead (src/schemas/incident-schemas.ts).
  roster: 'read-policy',
}
