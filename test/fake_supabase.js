// An in-memory stand-in for Supabase, with just enough of its query builder to filter tables. Load
// this before anything that uses supabaseClient.js, then fill in `db.tables` for each test.
const path = require('node:path')

const db = { tables: {}, users: [], failTable: null }

const PRIMARY_KEYS = { push_tokens: 'token', notification_preferences: 'customer_id' }

// The database won't delete a row while one of these still points to it.
const POINTED_TO_BY = {
    addresses: [['orders', 'delivery_address'], ['customers', 'default_address']],
    customers: [['orders', 'customer_id'], ['addresses', 'customer_id'], ['notifications', 'customer_id'], ['points_transactions', 'customer_id']]
}
const inUse = (table, id) => (POINTED_TO_BY[table] ?? []).some(([other, col]) => db.tables[other]?.some(row => row[col] === id))

/** What's in a column, or inside its JSON: "other->Payment->>id". */
const valueAt = (row, col) => col.split(/->>?/).reduce((value, key) => value?.[key], row)

// The database won't take a second order for the same payment.
const PAYMENT = 'other->Payment->>id'
const isPaidTwice = (table, row) => table === 'orders' && valueAt(row, PAYMENT) && db.tables.orders.some(other => valueAt(other, PAYMENT) === valueAt(row, PAYMENT))

function from(table) {
    let action = 'select'
    let payload
    let range = null
    let sort = null
    let columns = ''
    const filters = []
    const q = {
        select: wanted => { columns = wanted ?? ''; return q },
        insert: rows => { action = 'insert'; payload = [].concat(rows); return q },
        update: values => { action = 'update'; payload = values; return q },
        upsert: row => { action = 'upsert'; payload = row; return q },
        delete: () => { action = 'delete'; return q },
        eq: (col, v) => { filters.push(r => valueAt(r, col) === v); return q },
        neq: (col, v) => { filters.push(r => r[col] !== v); return q },
        in: (col, vs) => { filters.push(r => vs.includes(r[col])); return q },
        is: (col, v) => { filters.push(r => (r[col] ?? null) === v); return q },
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
                if (payload.some(row => isPaidTwice(table, row))) return { data: null, error: { code: '23505', message: 'duplicate key' } }
                const added = payload.map((row, i) => ({ id: Math.max(0, ...rows.map(({ id }) => id ?? 0)) + 1 + i, ...row }))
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
            if (action === 'delete' && rows.some(r => match(r) && inUse(table, r.id))) {
                return { data: null, error: { code: '23503', message: 'still referenced' } }
            }
            const hits = rows.filter(match).map(r => action === 'update' ? Object.assign(r, payload) : r)
            if (sort) hits.sort(sort)
            if (action === 'delete') db.tables[table] = rows.filter(r => !match(r))
            const data = range ? hits.slice(range[0], range[1] + 1) : hits
            return { data: data.map(row => withLinked(row, columns)), error: null }
        }).then(resolve, reject)
    }
    return q
}

// What `select` can bring along from another table, by how it's asked for.
const linked = (table, id) => db.tables[table]?.find(row => row.id === id) ?? null
const LINKS = {
    'customers (': row => ({ customers: linked('customers', row.customer_id) ?? undefined }),
    'customer:customers!orders_customer_id_fkey (': row => ({ customer: linked('customers', row.customer_id) }),
    'address:addresses!orders_delivery_address_fkey (': row => ({ address: linked('addresses', row.delivery_address) })
}

function withLinked(row, columns) {
    const asked = Object.keys(LINKS).filter(link => columns.includes(link))
    return asked.length > 0 ? Object.assign({ ...row }, ...asked.map(link => LINKS[link](row))) : row
}

const admin = {
    getUserById: async id => ({ data: { user: db.users.find(u => u.id === id) }, error: null }),
    listUsers: async ({ page, perPage }) => ({ data: { users: db.users.slice((page - 1) * perPage, page * perPage) }, error: null }),
    deleteUser: async id => {
        if (db.tables.customers.some(row => row.user_id === id)) return { data: null, error: { message: 'Database error deleting user' } }
        db.users = db.users.filter(u => u.id !== id)
        return { data: {}, error: null }
    }
}

require.cache[path.resolve(__dirname, '../supabaseClient.js')] = {
    id: 'supabaseClient', loaded: true, exports: { from, auth: { admin } }
}

module.exports = db
