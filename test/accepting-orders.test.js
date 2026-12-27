// Unit tests for pausing new orders, with a stubbed Supabase client (no network or database).
const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { stripe, payment } = require('./fake_stripe')

let rows
const inserted = []
const supabaseStub = {
    from: (table) => ({
        select: async () => ({ data: rows.map(row => ({ ...row })), error: null }),
        update: ({ value }) => ({
            eq: (_col, name) => ({
                select: async () => {
                    const matches = rows.filter(row => row.data === name)
                    matches.forEach(row => { row.value = value })
                    return { data: matches, error: null }
                }
            })
        }),
        insert: (row) => {
            if (table === 'app_data') {
                rows.push(row)
                return Promise.resolve({ error: null })
            }
            inserted.push(row)
            return { select: () => ({ single: async () => ({ data: { id: 1, ...row }, error: null }) }) }
        }
    })
}
require.cache[path.resolve(__dirname, '../supabaseClient.js')] = {
    id: 'supabaseClient', loaded: true, exports: supabaseStub
}

const appData = require('../services/app_data_service.js')
const { addOrder } = require('../services/order_service.js')
const { checkout } = require('../services/stripe_service.js')

const order = (payment_method) => ({
    customer_name: 'Test', customer_id: 1, stripe_id: 'cus_1', items: [], total_price: 5, is_delivery: false,
    payment_method, service_fee: 0.5, subtotal: 4.5
})

beforeEach(() => {
    rows = [{ data: 'Service Fee', value: 0.5 }]
    inserted.length = 0
    stripe.payments = [payment('pi_1')]
})

test('orders are accepted when the setting has never been saved', async () => {
    assert.equal(await appData.isAcceptingOrders(), true)
})

test('pausing and resuming applies straight away and keeps a single row', async () => {
    await appData.setAcceptingOrders(false)
    assert.equal(await appData.isAcceptingOrders(), false)
    await appData.setAcceptingOrders(true)
    assert.equal(await appData.isAcceptingOrders(), true)
    assert.equal(rows.filter(row => row.data === 'Accepting Orders').length, 1)
})

test('while paused, cash orders and card payments are refused', async () => {
    await appData.setAcceptingOrders(false)
    await assert.rejects(addOrder(order('CASH')), /not taking new orders/)
    await assert.rejects(checkout({ customer_id: 1, stripe_id: 'cus_1', items: [] }), /not taking new orders/)
    assert.equal(inserted.length, 0)
})

test('while paused, a card order that is already paid for still goes through', async () => {
    await appData.setAcceptingOrders(false)
    await addOrder(order('CARD'))
    assert.equal(inserted.length, 1)
})

test('after resuming, cash orders go through again', async () => {
    await appData.setAcceptingOrders(false)
    await appData.setAcceptingOrders(true)
    await addOrder(order('CASH'))
    assert.equal(inserted.length, 1)
})
