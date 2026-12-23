// @supabase/supabase-js stand-in backed by a REAL disposable Postgres, so the real
// Netlify handlers run end to end against the real migrations, locks and triggers.
// Every call is its own transaction, like PostgREST. Supports only what the shift
// handlers use. Never points at production: PGTEST_URL is required.
import pg from 'pg'

pg.types.setTypeParser(1700, Number)
pg.types.setTypeParser(20, Number)
pg.types.setTypeParser(1082, v => v)
pg.types.setTypeParser(1184, v => new Date(v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')).toISOString())

if (!process.env.PGTEST_URL) throw new Error('PGTEST_URL is required (a disposable Postgres)')
export const pool = new pg.Pool({ connectionString: process.env.PGTEST_URL, max: 12 })
export const hooks = { users: {}, before: null } // before(op): pause or observe a call

const id = name => '"' + name.replace(/"/g, '') + '"'
const columns = cols => (!cols || cols === '*') ? '*' : cols.split(',').map(c => id(c.trim())).join(', ')

class Query {
  constructor(table) { Object.assign(this, { table, op: 'select', where: [], params: [], tail: '', cols: '*', returning: false }) }
  bind(v) { this.params.push(v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v); return '$' + this.params.length }
  select(cols = '*', opts = {}) { if (this.op === 'select') { this.cols = cols; this.opts = opts } else this.returning = true; return this }
  insert(rows) { this.op = 'insert'; this.rows = Array.isArray(rows) ? rows : [rows]; return this }
  upsert(row, opts) { this.op = 'upsert'; this.rows = [row]; this.conflict = opts.onConflict; return this }
  update(values) { this.op = 'update'; this.values = values; return this }
  delete() { this.op = 'delete'; return this }
  cmp(c, o, v) { this.where.push([c, o, v]); return this }
  eq(c, v) { return this.cmp(c, '=', v) }
  gt(c, v) { return this.cmp(c, '>', v) }
  gte(c, v) { return this.cmp(c, '>=', v) }
  lte(c, v) { return this.cmp(c, '<=', v) }
  in(c, v) { return this.cmp(c, 'in', v) }
  order(c, o = {}) { this.tail += ` ORDER BY ${id(c)} ${o.ascending === false ? 'DESC' : 'ASC'}`; return this }
  limit(n) { this.tail += ` LIMIT ${Number(n)}`; return this }
  single() { this.one = 'single'; return this }
  maybeSingle() { this.one = 'maybe'; return this }
  filter() {
    if (!this.where.length) return ''
    return ' WHERE ' + this.where.map(([c, o, v]) => o === 'in' ? `${id(c)}::text = ANY(${this.bind(v.map(String))})` : `${id(c)} ${o} ${this.bind(v)}`).join(' AND ')
  }
  sql() {
    const t = 'public.' + id(this.table)
    if (this.op === 'select') return this.opts?.head ? `SELECT count(*)::int AS count FROM ${t}${this.filter()}` : `SELECT ${columns(this.cols)} FROM ${t}${this.filter()}${this.tail}`
    if (this.op === 'delete') return `DELETE FROM ${t}${this.filter()} RETURNING *`
    if (this.op === 'update') return `UPDATE ${t} SET ${Object.entries(this.values).map(([k, v]) => `${id(k)} = ${this.bind(v)}`).join(', ')}${this.filter()} RETURNING *`
    const keys = Object.keys(this.rows[0]).filter(k => this.rows.some(r => r[k] !== undefined))
    const values = this.rows.map(r => `(${keys.map(k => this.bind(r[k] ?? null)).join(', ')})`).join(', ')
    const conflict = this.op === 'upsert' ? ` ON CONFLICT (${this.conflict}) DO UPDATE SET ${keys.map(k => `${id(k)} = EXCLUDED.${id(k)}`).join(', ')}` : ''
    return `INSERT INTO ${t} (${keys.map(id).join(', ')}) VALUES ${values}${conflict} RETURNING *`
  }
  async run() {
    if (hooks.before) await hooks.before({ table: this.table, op: this.op })
    try {
      const { rows } = await pool.query(this.sql(), this.params)
      if (this.opts?.head) return { data: null, count: rows[0].count, error: null }
      if (this.one && rows.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows' } }
      if (this.one === 'single' && !rows.length) return { data: null, error: { code: 'PGRST116', message: 'no rows' } }
      if (this.one) return { data: rows[0] ?? null, error: null }
      return { data: this.op === 'select' || this.returning ? rows : null, count: rows.length, error: null }
    } catch (e) { return { data: null, error: { code: e.code, message: e.message, hint: e.hint } } }
  }
  then(ok, ko) { return this.run().then(ok, ko) }
}

export const createClient = () => ({
  from: table => new Query(table),
  rpc: async (fn, args = {}) => {
    if (hooks.before) await hooks.before({ rpc: fn })
    const keys = Object.keys(args)
    try {
      const { rows } = await pool.query(`SELECT public.${id(fn)}(${keys.map((k, i) => `${id(k)} => $${i + 1}`).join(', ')}) AS r`, keys.map(k => args[k]))
      return { data: rows[0]?.r ?? null, error: null }
    } catch (e) { return { data: null, error: { code: e.code, message: e.message } } }
  },
  auth: { getUser: async token => hooks.users[token] ? { data: { user: { id: hooks.users[token] } }, error: null } : { data: { user: null }, error: { message: 'bad token' } } },
})
