// In-memory stand-in for @supabase/supabase-js used by the function handler tests.
// Supports only the query-builder surface the tests exercise.
import { randomUUID } from 'node:crypto'

export const db = { tables: {}, users: {}, failInsertOn: null, throwInsertOn: null, failDeleteOn: null, throwDeleteOn: null, failAuthDelete: false, failAuthGet: false, loseResponseOn: null, tenantInsertCap: null, authUsers: {}, passwordUpdates: [], rpcCalls: [], rpcResult: null, failSelectOn: null, failUpdateOn: null, unique: {}, beforeUpdate: null }

export function resetDb(seed) {
  db.tables = structuredClone(seed.tables)
  db.users = { ...seed.users }
  db.failInsertOn = null
  db.throwInsertOn = null // insert throws (network/driver exception) instead of returning { error }
  db.failDeleteOn = null // delete returns { error } (cleanup failure)
  db.throwDeleteOn = null
  db.failAuthDelete = false
  db.failAuthGet = false // getUserById fails (outcome cannot be verified)
  db.loseResponseOn = null // 'auth' or a table: the write happens, then the call throws (lost response)
  db.tenantInsertCap = null // emulates the atomic hourly cap trigger on tenants
  db.authUsers = structuredClone(seed.authUsers || {})
  db.passwordUpdates = []
  db.rpcCalls = []
  db.rpcResult = null
  db.failSelectOn = null // read returns { error } that is not "no rows" (database unavailable)
  db.failUpdateOn = null
  db.unique = {} // { table: column }: a repeated value returns 23505
  db.beforeUpdate = null // runs once right before an update (concurrent write)
}

class Query {
  constructor(table) { this.table = table; this.filters = []; this.mode = 'select'; this.opts = {}; this.returning = false }
  select(_cols, opts = {}) { if (this.mode !== 'insert' && this.mode !== 'delete' && this.mode !== 'update') this.mode = 'select'; else this.returning = true; this.opts = opts; return this }
  insert(rows) { this.mode = 'insert'; this.rows = Array.isArray(rows) ? rows : [rows]; this.many = Array.isArray(rows); return this }
  update(patch) { this.mode = 'update'; this.patch = patch; return this }
  delete() { this.mode = 'delete'; return this }
  eq(c, v) { this.filters.push(r => r[c] === v); return this }
  is(c, v) { this.filters.push(r => (r[c] ?? null) === v); return this }
  in(c, vs) { this.filters.push(r => vs.includes(r[c])); return this }
  gt(c, v) { this.filters.push(r => Number(r[c]) > v); return this }
  gte(c, v) { this.filters.push(r => r[c] >= v); return this }
  lte(c, v) { this.filters.push(r => r[c] <= v); return this }
  single() { this.single_ = true; return this }
  maybeSingle() { this.maybe = true; return this }
  rowsOf() { return (db.tables[this.table] ||= []) }
  run() {
    if (this.mode === 'insert') {
      if (db.failInsertOn === this.table) return { data: null, error: { message: `forced failure on ${this.table}` } }
      const col = db.unique[this.table]
      if (col && this.rows.some(n => this.rowsOf().some(r => r[col] === n[col]))) return { data: null, error: { message: 'duplicate key', code: '23505' } }
      if (db.throwInsertOn === this.table) throw new Error(`forced exception on ${this.table}`)
      if (this.table === 'tenants' && db.tenantInsertCap != null) {
        const since = new Date(Date.now() - 60 * 60 * 1000).toISOString()
        if (this.rowsOf().filter(r => r.created_at >= since).length >= db.tenantInsertCap) {
          return { data: null, error: { message: 'signup_rate_limited', code: 'P0001' } }
        }
      }
      const stamp = this.table === 'tenants' ? { created_at: new Date().toISOString() } : {}
      const inserted = this.rows.map(r => ({ id: randomUUID(), ...stamp, ...structuredClone(r) }))
      this.rowsOf().push(...inserted)
      if (db.loseResponseOn === this.table) throw new Error(`response lost after insert on ${this.table}`)
      return { data: this.single_ ? inserted[0] : inserted, error: null }
    }
    if (this.mode === 'update' && db.beforeUpdate) { const hook = db.beforeUpdate; db.beforeUpdate = null; hook() }
    const matched = this.rowsOf().filter(r => this.filters.every(f => f(r)))
    if (this.mode === 'update') {
      if (db.failUpdateOn === this.table) return { data: null, error: { message: `forced update failure on ${this.table}` } }
      matched.forEach(r => Object.assign(r, structuredClone(this.patch)))
      return { data: this.returning ? structuredClone(matched) : null, error: null }
    }
    if (this.mode === 'delete') {
      if (db.failDeleteOn === this.table) return { data: null, error: { message: `forced delete failure on ${this.table}` } }
      if (db.throwDeleteOn === this.table) throw new Error(`forced delete exception on ${this.table}`)
      db.tables[this.table] = this.rowsOf().filter(r => !matched.includes(r))
      return { data: null, error: null }
    }
    if (db.failSelectOn === this.table) return { data: null, error: { message: 'connection lost', code: '08006' } }
    if (this.opts.head) return { data: null, count: matched.length, error: null }
    if (this.single_) return matched.length === 1 ? { data: structuredClone(matched[0]), error: null } : { data: null, error: { message: 'not single', code: 'PGRST116' } }
    if (this.maybe) return { data: matched[0] ?? null, error: null }
    return { data: matched, count: matched.length, error: null }
  }
  then(resolve, reject) { try { resolve(this.run()) } catch (e) { reject(e) } }
}

// Same contract as @supabase/supabase-js: API errors carry name 'AuthApiError'.
export const isAuthApiError = e => Boolean(e) && typeof e === 'object' && e.name === 'AuthApiError'

export function createClient() {
  return {
    from: table => new Query(table),
    rpc: async (fn, args) => {
      db.rpcCalls.push({ fn, args })
      return db.rpcResult ?? { data: null, error: null }
    },
    auth: {
      getUser: async token => db.users[token] ? { data: { user: db.users[token] }, error: null } : { data: { user: null }, error: { message: 'bad token' } },
      admin: {
        createUser: async attrs => {
          if (db.loseResponseOn === 'auth-before') throw new Error('network failure before auth createUser')
          if (Object.values(db.authUsers).some(u => u.email === attrs.email)) {
            return { data: { user: null }, error: { message: 'A user with this email address has already been registered', status: 422, code: 'email_exists' } }
          }
          const id = attrs.id ?? randomUUID()
          db.authUsers[id] = { id, email: attrs.email, email_confirm: attrs.email_confirm, user_metadata: structuredClone(attrs.user_metadata), app_metadata: structuredClone(attrs.app_metadata ?? {}) }
          if (db.loseResponseOn === 'auth') throw new Error('response lost after auth createUser')
          return { data: { user: db.authUsers[id] }, error: null }
        },
        getUserById: async id => {
          if (db.failAuthGet) return { data: { user: null }, error: { name: 'AuthRetryableFetchError', message: 'fetch failed', status: 0 } }
          if (!db.authUsers[id]) return { data: { user: null }, error: { name: 'AuthApiError', message: 'User not found', status: 404, code: 'user_not_found' } }
          return { data: { user: structuredClone(db.authUsers[id]) }, error: null }
        },
        deleteUser: async id => {
          if (db.failAuthDelete) return { data: null, error: { message: 'forced auth delete failure' } }
          if (!db.authUsers[id]) return { data: null, error: { message: 'User not found', status: 404, code: 'user_not_found' } }
          delete db.authUsers[id]
          return { data: {}, error: null }
        },
        updateUserById: async (id, attrs) => {
          const u = db.authUsers[id]
          if (!u) return { data: { user: null }, error: { message: 'user not found' } }
          db.passwordUpdates.push({ id, password: attrs.password })
          return { data: { user: { id, email: u.email } }, error: null }
        },
      },
    },
  }
}

