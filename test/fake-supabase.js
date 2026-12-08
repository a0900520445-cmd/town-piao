'use strict';
/**
 * 記憶體內的 Supabase 替身：只實作本專案用到的查詢語法，
 * 讓測試不必連線到真正的資料庫。僅供 test/ 使用。
 */
const crypto = require('crypto');

const DEFAULTS = {
  elections: { commission_name: '選舉委員會', election_date: null, status: 'preparing', total_electors: 0, is_current: false, is_demo: false, finished_at: null },
  candidates: { party: '無黨籍', party_color: '#1f5fa8', slogan: null, bio: null, photo_url: null, is_elected: false },
  stations: { electors: 0, status: 'pending', invalid_votes: 0, counted_at: null, updated_by: null },
  station_votes: { votes: 0 },
  announcements: { election_id: null, body: null, level: 'info', pinned: false, published: true },
  admins: { role: 'operator', is_active: true, failed_attempts: 0, locked_until: null, token_version: 0, last_login_at: null },
  audit_logs: { admin_id: null, admin_name: null, target: null, detail: null, ip: null },
  snapshots: {},
  auto_plans: { status: 'running', finish_action: 'none', winner_id: null, invalid_total: 0, ended_at: null },
};
const SERIAL = new Set(['audit_logs', 'snapshots']);
const NO_ID = new Set(['station_votes']);
const UNIQUE = {
  candidates: [['election_id', 'number']],
  stations: [['election_id', 'code']],
  admins: [['username']],
  station_votes: [['station_id', 'candidate_id']],
};
const CASCADE = {
  elections: [['candidates', 'election_id'], ['stations', 'election_id'], ['station_votes', 'election_id'], ['announcements', 'election_id'], ['snapshots', 'election_id'], ['auto_plans', 'election_id']],
  stations: [['station_votes', 'station_id']],
  candidates: [['station_votes', 'candidate_id']],
};

const tables = Object.fromEntries(Object.keys(DEFAULTS).map((t) => [t, []]));
const counters = { audit_logs: 0, snapshots: 0 };
let lastTs = 0;
const now = () => {
  lastTs = Math.max(Date.now(), lastTs + 1);
  return new Date(lastTs).toISOString();
};

const err = (code, message) => ({ data: null, error: { code, message } });

function cmp(a, b) {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  return a < b ? -1 : 1;
}

function parseOr(expr) {
  const preds = expr.split(',').map((part) => {
    const [col, op, ...rest] = part.split('.');
    const val = rest.join('.');
    if (op === 'is' && val === 'null') return (r) => r[col] === null || r[col] === undefined;
    if (op === 'eq') return (r) => String(r[col]) === val;
    throw new Error('fake: unsupported or() ' + part);
  });
  return (r) => preds.some((p) => p(r));
}

class Query {
  constructor(table) {
    this.table = table;
    this.op = 'select';
    this.filters = [];
    this.orders = [];
    this.returning = false;
  }
  select() { if (this.op !== 'select') this.returning = true; return this; }
  insert(rows) { this.op = 'insert'; this.payload = rows; return this; }
  update(patch) { this.op = 'update'; this.payload = patch; return this; }
  delete() { this.op = 'delete'; return this; }
  upsert(rows, opts) { this.op = 'upsert'; this.payload = rows; this.conflict = (opts.onConflict || '').split(','); return this; }
  eq(c, v) { this.filters.push((r) => r[c] === v); return this; }
  neq(c, v) { this.filters.push((r) => r[c] !== v); return this; }
  gt(c, v) { this.filters.push((r) => r[c] > v); return this; }
  lt(c, v) { this.filters.push((r) => r[c] < v); return this; }
  like(c, p) { const re = new RegExp('^' + p.replace(/%/g, '.*') + '$'); this.filters.push((r) => re.test(r[c] || '')); return this; }
  or(expr) { this.filters.push(parseOr(expr)); return this; }
  order(c, o = {}) { this.orders.push({ c, asc: o.ascending !== false }); return this; }
  limit(n) { this.lim = n; return this; }
  range(a, b) { this.rng = [a, b]; return this; }
  then(res, rej) { return Promise.resolve().then(() => this.run()).then(res, rej); }

  match() { return tables[this.table].filter((r) => this.filters.every((f) => f(r))); }

  build(row) {
    const out = { ...DEFAULTS[this.table], ...row };
    if (!NO_ID.has(this.table) && out.id === undefined) out.id = SERIAL.has(this.table) ? ++counters[this.table] : crypto.randomUUID();
    const ts = now();
    if (out.created_at === undefined && this.table !== 'snapshots' && this.table !== 'station_votes') out.created_at = ts;
    if (['elections', 'candidates', 'stations', 'station_votes', 'announcements', 'admins', 'auto_plans'].includes(this.table)) out.updated_at = ts;
    if (this.table === 'snapshots') out.taken_at = ts;
    if (this.table === 'auto_plans' && out.started_at === undefined) out.started_at = ts;
    return out;
  }

  violates(row, ignore) {
    if (this.table === 'elections' && row.is_current && tables.elections.some((r) => r !== ignore && r.is_current)) return true;
    if (this.table === 'auto_plans' && row.status === 'running' && tables.auto_plans.some((r) => r !== ignore && r.status === 'running' && r.election_id === row.election_id)) return true;
    return (UNIQUE[this.table] || []).some((cols) => tables[this.table].some((r) => r !== ignore && cols.every((c) => r[c] === row[c])));
  }

  cascade(rows) {
    for (const row of rows) {
      for (const [t, col] of CASCADE[this.table] || []) {
        const child = new Query(t);
        child.filters.push((r) => r[col] === row.id);
        child.delete().run();
      }
    }
  }

  run() {
    const t = tables[this.table];
    if (this.op === 'insert') {
      const list = (Array.isArray(this.payload) ? this.payload : [this.payload]).map((r) => this.build(r));
      for (const r of list) {
        if (this.violates(r)) return err('23505', 'duplicate key value');
        t.push(r);
      }
      return { data: this.returning ? list.map((r) => ({ ...r })) : null, error: null };
    }
    if (this.op === 'upsert') {
      const out = [];
      const keyOf = (r) => this.conflict.map((c) => r[c]).join('|');
      const index = new Map(t.map((r) => [keyOf(r), r]));
      for (const raw of this.payload) {
        const existing = index.get(keyOf(raw));
        if (existing) { Object.assign(existing, raw, { updated_at: now() }); out.push(existing); } else { const r = this.build(raw); t.push(r); index.set(keyOf(r), r); out.push(r); }
      }
      return { data: this.returning ? out.map((r) => ({ ...r })) : null, error: null };
    }
    if (this.op === 'update') {
      const rows = this.match();
      for (const r of rows) {
        const next = { ...r, ...this.payload };
        if (this.violates(next, r)) return err('23505', 'duplicate key value');
      }
      rows.forEach((r) => Object.assign(r, this.payload, 'updated_at' in r ? { updated_at: now() } : {}));
      return { data: this.returning ? rows.map((r) => ({ ...r })) : null, error: null };
    }
    if (this.op === 'delete') {
      const rows = this.match();
      this.cascade(rows);
      tables[this.table] = t.filter((r) => !rows.includes(r));
      return { data: this.returning ? rows : null, error: null };
    }
    let rows = this.match().map((r) => ({ ...r }));
    rows.sort((a, b) => {
      for (const o of this.orders) {
        const d = cmp(a[o.c], b[o.c]);
        if (d) return o.asc ? d : -d;
      }
      return 0;
    });
    // boolean 降冪時 true 要排在前面（cmp 對 true/false 已能正確處理）
    if (this.rng) rows = rows.slice(this.rng[0], this.rng[1] + 1);
    if (this.lim !== undefined) rows = rows.slice(0, this.lim);
    // Supabase（PostgREST）預設每次最多回傳 1000 筆，不管 limit 設多大；這裡一併模擬，才抓得到漏資料的 bug
    rows = rows.slice(0, 1000);
    return { data: rows, error: null };
  }
}

const storage = {
  from: () => ({
    upload: async () => ({ data: {}, error: null }),
    getPublicUrl: (p) => ({ data: { publicUrl: 'https://example.test/storage/' + p } }),
  }),
  createBucket: async () => ({ data: {}, error: null }),
};

class DbError extends Error {
  constructor(e) { super(e.message); this.code = e.code; this.status = 500; }
}
const unwrap = (r) => { if (r.error) throw new DbError(r.error); return r.data; };
async function fetchAll(build, size = 1000, concurrency = 4) {
  const page = async (n) => {
    const { data, error } = await build().range(n * size, n * size + size - 1);
    if (error) throw new DbError(error);
    return data;
  };
  const rows = [];
  const first = await page(0);
  rows.push(...first);
  if (first.length < size) return rows;
  for (let start = 1; ; start += concurrency) {
    const parts = await Promise.all(Array.from({ length: concurrency }, (_, k) => page(start + k)));
    let done = false;
    for (const part of parts) { rows.push(...part); if (part.length < size) { done = true; break; } }
    if (done) return rows;
  }
}

module.exports = { db: { from: (t) => new Query(t), storage }, unwrap, fetchAll, DbError, tables };
