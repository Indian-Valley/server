// An in-memory stand-in for Supabase, with just enough of its query builder to filter tables. Load
// this before anything that uses supabaseClient.js, then fill in `db.tables` for each test.
const path = require('node:path')

const db = { tables: {}, users: [], failTable: null }

const PRIMARY_KEYS = { push_tokens: 'token', notification_preferences: 'customer_id' }

function from(table) {
    let action = 'select'
    let payload
    let range = null
    let sort = null
    let withCustomers = false
    const filters = []
    const q = {
        select: columns => { withCustomers = columns?.includes('customers (') ?? false; return q },
        insert: rows => { action = 'insert'; payload = [].concat(rows); return q },
        update: values => { action = 'update'; payload = values; return q },
        upsert: row => { action = 'upsert'; payload = row; return q },
        delete: () => { action = 'delete'; return q },
        eq: (col, v) => { filters.push(r => r[col] === v); return q },
        neq: (col, v) => { filters.push(r => r[col] !== v); return q },
        in: (col, vs) => { filters.push(r => vs.includes(r[col])); return q },
        not: (col, _op, v) => { filters.push(r => r[col] !== v); return q },
        gte: (col, v) => { filters.push(r => r[col] >= v); return q },
        lt: (col, v) => { filters.push(r => r[col] < v); return q },
        order: (col, { ascending = true } = {}) => { sort = (a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (ascending ? 1 : -1); return q },
        range: (first, last) => { range = [first, last]; return q },
        maybeSingle: async () => { const { data, error } = await q; return { data: data?.[0] ?? null, error } },
        single: () => q.maybeSingle(),
        then: (resolve, reject) => Promise.resolve().then(() => {
            if (db.failTable === table) return { data: null, error: { message: 'missing table' } }
            const rows = db.tables[table]
            const match = r => filters.every(f => f(r))
            if (action === 'insert') {
                const added = payload.map(row => ({ id: rows.length + 1, ...row }))
                rows.push(...added)
                return { data: added, error: null }
            }
            if (action === 'upsert') {
                const key = PRIMARY_KEYS[table]
                let row = rows.find(r => r[key] === payload[key])
                if (row) Object.assign(row, payload)
                else rows.push(row = { ...payload })
                return { data: [row], error: null }
            }
            const hits = rows.filter(match).map(r => action === 'update' ? Object.assign(r, payload) : r)
            if (sort) hits.sort(sort)
            if (action === 'delete') db.tables[table] = rows.filter(r => !match(r))
            const data = range ? hits.slice(range[0], range[1] + 1) : hits
            return {
                data: withCustomers ? data.map(r => ({ ...r, customers: db.tables.customers.find(c => c.id === r.customer_id) })) : data,
                error: null
            }
        }).then(resolve, reject)
    }
    return q
}

const admin = {
    getUserById: async id => ({ data: { user: db.users.find(u => u.id === id) }, error: null }),
    listUsers: async ({ page, perPage }) => ({ data: { users: db.users.slice((page - 1) * perPage, page * perPage) }, error: null }),
    deleteUser: async id => { db.users = db.users.filter(u => u.id !== id); return { data: {}, error: null } }
}

require.cache[path.resolve(__dirname, '../supabaseClient.js')] = {
    id: 'supabaseClient', loaded: true, exports: { from, auth: { admin } }
}

module.exports = db
