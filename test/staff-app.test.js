// Unit tests for what the staff app is given: orders with who they're for and where they're going,
// and events as they happen. Stubbed Supabase and Stripe (no network or database).
const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const db = require('./fake_supabase')
require('./fake_stripe')

const events = require('../controllers/events/staff_event_controller.js')
const appData = require('../services/app_data_service.js')
const orders = require('../services/order_service.js')

const settle = () => new Promise(resolve => setTimeout(resolve, 20)) // for what's done in the background

const SAM = { id: 1, first_names: 'Sam', last_name: 'Lee', tel: '07700 900123' }
const HOME = { id: 7, customer_id: 1, line1: '1 High Street', line2: null, town: 'Orpington', postcode: 'BR5 2RA', delivery_notes: 'Ring twice' }

/** A till that's listening. `heard` fills up with the events it's sent. */
function connect() {
    const till = { heard: [], headers: {} }
    const res = {
        setHeader: (name, value) => { till.headers[name] = value },
        write: text => {
            const [, json] = /^data: (.*)\n\n$/s.exec(text)
            till.heard.push(JSON.parse(json))
        }
    }
    events.receiveStaffConnection({ on: (_event, close) => { till.close = close } }, res)
    return till
}

const tills = []
const newTill = () => {
    const till = connect()
    tills.push(till)
    till.greeting = till.heard.shift()
    return till
}

beforeEach(async () => {
    tills.splice(0).forEach(till => till.close())
    db.failTable = null
    db.users = []
    db.tables = {
        customers: [SAM], addresses: [HOME], orders: [], notification_preferences: [], notifications: [], push_tokens: [],
        app_data: [{ data: 'Menu Version', value: 1 }, { data: 'Service Fee', value: 0.5 }], menu_categories: [], menu_items: []
    }
    await appData.setAcceptingOrders(true) // also forgets the last test's app_data
})

const placeOrder = changes => orders.addOrder({
    customer_name: 'Sam Lee', customer_id: 1, stripe_id: 'cus_1', items: [{ name: 'NAAN', quantity: 1, price: 3.25 }], subtotal: 3.25, service_fee: 0.5,
    total_price: 3.75, is_delivery: false, is_asap: true, target_time: '18:45', payment_method: 'CASH', ...changes
})

test('every list of orders comes with the customer and the address', async () => {
    const now = new Date(), yesterday = new Date(now - 24 * 60 * 60 * 1000)
    db.tables.orders = [
        { id: 1, customer_id: 1, delivery_address: 7, is_delivery: true, status: 'PENDING', created_at: yesterday.toISOString() },
        { id: 2, customer_id: 1, delivery_address: null, is_delivery: false, status: 'PENDING', created_at: yesterday.toISOString() },
        { id: 3, customer_id: null, delivery_address: null, is_delivery: false, status: 'PENDING', created_at: yesterday.toISOString() } // since deleted their account
    ]
    const lists = [
        await orders.getOrdersBetween(new Date(yesterday - 1000).toISOString(), now.toISOString()),
        await orders.getOpenOrdersBefore(now.toISOString())
    ]
    for (const list of lists) {
        const [deleted, collection, delivery] = list
        assert.equal(delivery.customer.tel, SAM.tel)
        assert.equal(delivery.address.delivery_notes, HOME.delivery_notes)
        assert.equal(collection.customer.first_names, 'Sam')
        assert.equal(collection.address, null)
        assert.equal(deleted.customer, null)
    }
})

test('today\'s orders come with them too', async () => {
    db.tables.orders = [{ id: 4, customer_id: 1, delivery_address: 7, is_delivery: true, status: 'PENDING', created_at: 'Z' }] // after any date
    const [order] = await orders.getTodayOrders()
    assert.equal(order.customer.tel, SAM.tel)
    assert.equal(order.address.postcode, HOME.postcode)
})

test('a new order is sent to every till, with all it needs to show and print it', async () => {
    const [front, back] = [newTill(), newTill()]
    const placed = await placeOrder({ is_delivery: true, delivery_address: 7 })
    await settle()
    for (const till of [front, back]) {
        assert.equal(till.heard.length, 1)
        const [{ type, order }] = till.heard
        assert.equal(type, 'NEW_ORDER')
        assert.equal(order.id, placed.id)
        assert.equal(order.items[0].name, 'NAAN')
        assert.equal(order.customer.tel, SAM.tel)
        assert.equal(order.address.line1, HOME.line1)
    }
    assert.equal(placed.customer, undefined) // the customer's own app is answered as before
})

test('tills are still told about an order that can\'t be looked up', async () => {
    const till = newTill()
    const placing = placeOrder()
    // The order is saved by now; only looking it up again for the tills fails.
    await placing
    db.failTable = 'orders'
    await settle()
    assert.deepEqual(till.heard.map(({ type }) => type), ['NEW_ORDER'])
})

test('a till knows it\'s connected straight away, and is pinged until it leaves', () => {
    const [stays, leaves] = [newTill(), newTill()]
    assert.equal(stays.headers['Content-Type'], 'text/event-stream')
    assert.deepEqual(stays.greeting, { type: 'PING' })
    events.ping()
    leaves.close()
    events.ping()
    assert.deepEqual(stays.heard, [{ type: 'PING' }, { type: 'PING' }])
    assert.deepEqual(leaves.heard, [{ type: 'PING' }])
})
