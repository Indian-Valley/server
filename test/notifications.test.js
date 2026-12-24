// Unit tests for posts to customers, push notifications and bulk closing, with stubbed Supabase
// and Expo (no network or database).
const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

let tables
let failTable = null

// Just enough of the Supabase query builder to filter in-memory tables.
function query(table) {
    let action = 'select'
    let payload
    const filters = []
    let range = null
    const q = {
        select: () => q,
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
        order: () => q,
        range: (from, to) => { range = [from, to]; return q },
        maybeSingle: async () => { const { data, error } = await q; return { data: data?.[0] ?? null, error } },
        then: (resolve, reject) => Promise.resolve().then(() => {
            if (failTable === table) return { data: null, error: { message: 'missing table' } }
            const rows = tables[table]
            const match = r => filters.every(f => f(r))
            if (action === 'insert') { rows.push(...payload); return { data: payload, error: null } }
            if (action === 'upsert') {
                tables[table] = rows.filter(r => r.token !== payload.token).concat(payload)
                return { data: [payload], error: null }
            }
            const hits = rows.filter(match)
            if (action === 'update') hits.forEach(r => Object.assign(r, payload))
            if (action === 'delete') tables[table] = rows.filter(r => !match(r))
            return { data: range ? hits.slice(range[0], range[1] + 1) : hits, error: null }
        }).then(resolve, reject)
    }
    return q
}
require.cache[path.resolve(__dirname, '../supabaseClient.js')] = {
    id: 'supabaseClient', loaded: true, exports: { from: query }
}

let pushes
global.fetch = async (_url, { body }) => {
    const messages = JSON.parse(body)
    pushes.push(...messages)
    return {
        json: async () => ({
            data: messages.map(m => m.to.includes('gone')
                ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }
                : { status: 'ok', id: '1' })
        })
    }
}

const { broadcast } = require('../services/notification_service.js')
const { registerToken, removeToken } = require('../services/push_service.js')
const orders = require('../services/order_service.js')

const device = (name, customer_id, prefs) => ({
    token: `ExponentPushToken[${name}]`, customer_id, order_updates: true, offers: false, other: false, ...prefs
})
const post = { category: 'promo', title: 'Half price', message: 'Tonight only' }

beforeEach(() => {
    failTable = null
    pushes = []
    tables = {
        customers: [{ id: 1, user_id: 'a' }, { id: 2, user_id: 'b' }, { id: 3, user_id: null }],
        notifications: [],
        push_tokens: [
            device('yes', 1, { offers: true }),
            device('orders-only', 2),
            device('gone', 2, { offers: true })
        ],
        orders: [
            { id: 1, status: 'PENDING', customer_id: 1, created_at: '2026-08-31T12:00:00.000Z' },
            { id: 2, status: 'COMPLETED', customer_id: 1, created_at: '2026-08-31T13:00:00.000Z' },
            { id: 3, status: 'PENDING', customer_id: 1, created_at: '2026-09-01T12:00:00.000Z' }
        ]
    }
})

test('a post is saved for every active customer but not deleted accounts', async () => {
    const result = await broadcast(post)
    assert.equal(result.customers, 2)
    assert.deepEqual(tables.notifications.map(n => n.customer_id), [1, 2])
    assert.equal(tables.notifications[0].type, 'PROMO')
})

test('only devices that opted in to offers are pushed, and dead ones are removed', async () => {
    const result = await broadcast(post)
    assert.deepEqual(pushes.map(p => p.to), ['ExponentPushToken[yes]', 'ExponentPushToken[gone]'])
    assert.equal(result.pushed, 1)
    assert.equal(tables.push_tokens.some(t => t.token.includes('gone')), false)
})

test('more than 1000 customers all receive a post', async () => {
    tables.customers = Array.from({ length: 2300 }, (_, i) => ({ id: i + 1, user_id: `u${i}` }))
    assert.equal((await broadcast(post)).customers, 2300)
    assert.equal(tables.notifications.length, 2300)
})

test('a post still goes out in the app when push is not set up', async () => {
    failTable = 'push_tokens'
    assert.deepEqual(await broadcast(post), { customers: 2, pushed: 0 })
})

test('invalid posts are refused before anything is sent', async () => {
    for (const bad of [{ ...post, category: 'nope' }, { ...post, category: 'toString' }, { ...post, title: '  ' }, { ...post, message: 'x'.repeat(501) }]) {
        await assert.rejects(broadcast(bad))
    }
    assert.equal(tables.notifications.length, 0)
})

test('registering a phone moves it to the customer now signed in, and only they can remove it', async () => {
    const token = 'ExponentPushToken[yes]'
    await registerToken(2, { token, order_updates: true })
    const row = tables.push_tokens.find(t => t.token === token)
    assert.equal(row.customer_id, 2)
    assert.equal(row.offers, false)

    await removeToken(1, token)
    assert.ok(tables.push_tokens.some(t => t.token === token))
    await removeToken(2, token)
    assert.ok(!tables.push_tokens.some(t => t.token === token))
    await assert.rejects(registerToken(1, { token: 'rubbish' }))
})

test('a status update pushes friendly wording to that customer only', async () => {
    await orders.updateOrderStatus(1, { status: 'DELIVERING' })
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.deepEqual(pushes.map(p => [p.to, p.body]), [['ExponentPushToken[yes]', 'Your order is on its way!']])
})

test('bulk close only closes the chosen open orders and tells nobody', async () => {
    assert.deepEqual(await orders.bulkCloseOrders([1, 2]), [1])
    assert.equal(tables.orders[2].status, 'PENDING')
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(pushes.length + tables.notifications.length, 0)
    for (const bad of [undefined, [], ['1'], [1.5]]) await assert.rejects(orders.bulkCloseOrders(bad))
})

test('orders are looked up by day, and open orders by cut-off', async () => {
    const day = await orders.getOrdersBetween('2026-08-31T00:00:00Z', '2026-09-01T00:00:00Z')
    assert.deepEqual(day.map(o => o.id), [1, 2])
    assert.deepEqual((await orders.getOpenOrdersBefore('2026-09-01T00:00:00Z')).map(o => o.id), [1])
    await assert.rejects(orders.getOrdersBetween('nope', '2026-09-01T00:00:00Z'))
})
