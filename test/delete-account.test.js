// Unit tests for what's erased when a customer deletes their account, and what the restaurant keeps,
// with stubbed Supabase and Stripe (no network or database).
const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const db = require('./fake_supabase')
const { stripe } = require('./fake_stripe')

const { deleteAccount, closeAccount, finishDeletedAccounts } = require('../services/delete_account_service.js')
const { removeCustomerAddress } = require('../services/address_service.js')
const { broadcast } = require('../services/notification_service.js')
const orders = require('../services/order_service.js')

const settle = () => new Promise(resolve => setTimeout(resolve, 20)) // for what's done in the background
const hoursAgo = hours => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString()

// Customer 1 (Sam) is the one who leaves. Everything with these in it is about them.
const ABOUT_SAM = /Sam|Lee|07700 900123|High Street|Mill Lane|BR5|nuts|doorbell|4242|cus_sam|token-sam|Points earned/

const samsOrder = (id, changes) => ({
    id, customer_id: 1, customer_name: 'Sam Lee', items: [{ name: 'NAAN', quantity: 2, price: 3.25 }], total_price: 7, is_delivery: true, delivery_address: 5,
    status: 'COMPLETED', created_at: hoursAgo(100), payment_method: 'CARD', notes: 'No nuts please. The doorbell is broken',
    other: { 'Subtotal': 6.5, 'Service Fee': 0.5, 'Payment': { method: 'Visa', last4: '4242', wallet: 'Apple Pay', amount: 7 } }, ...changes
})

let alexs // everything of the other customer's, which must never change

beforeEach(() => {
    stripe.customers = ['cus_sam', 'cus_alex']
    stripe.down = false
    db.failTable = null
    db.users = [{ id: 'sam', email: 'sam@example.com' }, { id: 'alex', email: 'alex@example.com' }]
    db.tables = {
        customers: [
            { id: 1, user_id: 'sam', first_names: 'Sam', last_name: 'Lee', tel: '07700 900123', default_address: 5, stripe_id: 'cus_sam', points_balance: 70 },
            { id: 2, user_id: 'alex', first_names: 'Alex', last_name: 'Ray', tel: '020 8300 9099', default_address: 8, stripe_id: 'cus_alex', points_balance: 10 }
        ],
        addresses: [
            { id: 5, customer_id: 1, line1: '1 High Street', town: 'Orpington', postcode: 'BR5 1AA' },
            { id: 6, customer_id: null, line1: '2 Mill Lane', town: 'Orpington', postcode: 'BR5 1AB' }, // Sam removed this one
            { id: 7, customer_id: 1, line1: '3 Mill Lane', town: 'Orpington', postcode: 'BR5 1AC' },
            { id: 8, customer_id: 2, line1: '9 Church Road', town: 'Sidcup', postcode: 'DA14 4AA' }
        ],
        orders: [
            samsOrder(10), samsOrder(11, { delivery_address: 6 }),
            { id: 12, customer_id: 2, customer_name: 'Alex Ray', delivery_address: 8, items: [], status: 'PENDING', created_at: hoursAgo(1), notes: 'Extra hot', other: {} }
        ],
        points_transactions: [{ id: 1, customer_id: 1, amount: 70, description: 'Points earned on Order #10' }, { id: 2, customer_id: 2, amount: 10, description: 'Welcome' }],
        notifications: [{ id: 1, customer_id: 1, title: 'Hi Sam' }, { id: 2, customer_id: 2, title: 'Hi Alex' }],
        push_tokens: [{ token: 'token-sam', customer_id: 1 }, { token: 'token-alex', customer_id: 2 }],
        notification_preferences: [{ customer_id: 1, email_offers: true }, { customer_id: 2, email_offers: true }]
    }
    alexs = rowsOfAlex()
})

const rowsOfAlex = () => structuredClone(Object.values(db.tables).flat().filter(row => row.customer_id === 2 || row.user_id === 'alex'))
const theOrder = id => db.tables.orders.find(order => order.id === id)

/** Nothing about Sam is left anywhere, and nothing of Alex's has changed. */
function assertErased() {
    assert.doesNotMatch(JSON.stringify([db.tables, db.users, stripe.customers]), ABOUT_SAM)
    assert.deepEqual(db.tables.customers.map(({ id }) => id), [2])
    assert.deepEqual(rowsOfAlex(), alexs)
    assert.deepEqual(db.users.map(({ id }) => id), ['alex'])
    assert.deepEqual(stripe.customers, ['cus_alex'])
}

test('everything about the customer is erased, and what was sold is kept', async () => {
    const { created_at } = theOrder(10)
    await deleteAccount('sam')
    assertErased()
    assert.deepEqual(theOrder(10), {
        id: 10, customer_id: null, customer_name: 'Deleted customer', items: [{ name: 'NAAN', quantity: 2, price: 3.25 }], total_price: 7, is_delivery: true,
        delivery_address: null, status: 'COMPLETED', created_at, payment_method: 'CARD', notes: null,
        other: { 'Subtotal': 6.5, 'Service Fee': 0.5, 'Payment': { method: 'Visa', wallet: 'Apple Pay', amount: 7 } }
    })
    assert.equal(db.tables.orders.length, 3)
})

test('a customer who never ordered, or was never added to Stripe, can leave too', async () => {
    db.tables.orders = db.tables.orders.filter(order => order.customer_id === 2)
    db.tables.addresses = db.tables.addresses.filter(address => address.id !== 6)
    Object.assign(db.tables.customers[0], { stripe_id: null, default_address: null })
    stripe.customers = ['cus_alex']
    await deleteAccount('sam')
    assertErased()
})

test('a customer Stripe no longer knows is erased all the same', async () => {
    stripe.customers = ['cus_alex']
    await deleteAccount('sam')
    assertErased()
})

test('an order that\'s under way can still be delivered, and is erased once it has been', async () => {
    db.tables.orders.push(samsOrder(13, { status: 'PENDING', created_at: hoursAgo(1) }))
    await deleteAccount('sam')
    await finishDeletedAccounts() // it's not finished yet, so this mustn't change anything

    const [forTheTill] = (await orders.getOrdersBetween(hoursAgo(2), hoursAgo(0))).filter(order => order.id === 13)
    assert.equal(forTheTill.customer_name, 'Sam Lee')
    assert.equal(forTheTill.customer.tel, '07700 900123')
    assert.equal(forTheTill.address.line1, '1 High Street')
    assert.match(forTheTill.notes, /No nuts/)

    // Everything that isn't for that order has gone already, and they can't sign in.
    assert.equal(theOrder(10).customer_name, 'Deleted customer')
    assert.deepEqual(db.tables.addresses.map(({ id }) => id), [5, 8])
    assert.deepEqual(db.users.map(({ id }) => id), ['alex'])
    assert.deepEqual(stripe.customers, ['cus_alex'])
    const { first_names, stripe_id, points_balance } = db.tables.customers[0]
    assert.deepEqual({ first_names, stripe_id, points_balance }, { first_names: null, stripe_id: null, points_balance: null })

    await orders.updateOrderStatus(13, { status: 'COMPLETED' })
    await settle()
    await finishDeletedAccounts()
    assertErased()
    assert.equal(theOrder(13).total_price, 7)
})

test('an order that\'s cancelled after they left is erased with its address, even one they had removed', async () => {
    db.tables.orders = [...db.tables.orders.filter(order => order.id !== 11), samsOrder(13, { status: 'PENDING', created_at: hoursAgo(1), delivery_address: 6 })]
    await deleteAccount('sam')
    assert.deepEqual(db.tables.addresses.map(({ id }) => id), [6, 8])
    await orders.deleteOrder(13)
    await finishDeletedAccounts()
    assertErased()
})

test('an order nobody marked as done isn\'t waited for longer than a day', async () => {
    db.tables.orders.push(samsOrder(13, { status: 'DELIVERING', created_at: hoursAgo(25) }))
    await deleteAccount('sam')
    assertErased()
    assert.equal(theOrder(13).status, 'DELIVERING')
})

test('if Stripe is down they can still leave, and their cards are erased when it\'s back', async () => {
    stripe.down = true
    await deleteAccount('sam')
    assert.deepEqual(db.users.map(({ id }) => id), ['alex'])
    assert.equal(db.tables.customers[0].stripe_id, 'cus_sam')
    stripe.down = false
    await finishDeletedAccounts()
    assertErased()
})

test('whichever step fails, it\'s finished later', async () => {
    const start = structuredClone(db.tables), users = db.users
    for (const table of ['addresses', 'orders', 'points_transactions', 'notifications', 'push_tokens', 'notification_preferences']) {
        db.tables = structuredClone(start)
        db.users = users
        stripe.customers = ['cus_sam', 'cus_alex']
        db.failTable = table
        await deleteAccount('sam')
        assert.equal(db.tables.customers.length, 2, table)
        db.failTable = null
        await finishDeletedAccounts()
        assertErased()
    }
})

test('if the login can\'t be deleted they\'re told, and can try again', async () => {
    db.failTable = 'customers'
    await assert.rejects(deleteAccount('sam'))
    db.failTable = null
    await deleteAccount('sam')
    assertErased()
})

test('an account can be closed now and erased later', async () => {
    assert.deepEqual(await closeAccount('sam'), [1])
    assert.deepEqual(db.users.map(({ id }) => id), ['alex'])
    await finishDeletedAccounts()
    assertErased()
})

test('nobody is erased who hasn\'t asked', async () => {
    db.tables.customers.push({ id: 3, user_id: null, first_names: 'Old', last_name: 'Account' }, { id: 4, user_id: 'new', first_names: null, last_name: null })
    const before = structuredClone(db.tables)
    await finishDeletedAccounts()
    assert.deepEqual(db.tables, before)
})

test('posts don\'t go to a customer who\'s only waiting for their last order', async () => {
    db.tables.orders.push(samsOrder(13, { status: 'PENDING', created_at: hoursAgo(1) }))
    await deleteAccount('sam')
    db.tables.notifications = []
    assert.equal((await broadcast({ category: 'promo', title: 'Half price', message: 'Tonight only' })).customers, 1)
    assert.deepEqual(db.tables.notifications.map(({ customer_id }) => customer_id), [2])
})

// ── Removing one address ──

test('an address that\'s removed is erased, unless an order went there', async () => {
    await removeCustomerAddress({ id: 7, customer_id: 1 })
    assert.deepEqual(db.tables.addresses.map(({ id }) => id), [5, 6, 8])
    assert.equal(db.tables.customers[0].default_address, 5)

    await removeCustomerAddress({ id: 5, customer_id: 1 }) // order 10 went there
    assert.equal(db.tables.addresses.find(({ id }) => id === 5).customer_id, null)
    assert.equal(db.tables.customers[0].default_address, null)

    await orders.deleteOrder(10)
    assert.deepEqual(db.tables.addresses.map(({ id }) => id), [6, 8])
})

test('cancelling an order leaves an address that\'s still saved', async () => {
    db.tables.orders.push(samsOrder(13, { delivery_address: 7 }))
    await orders.deleteOrder(13)
    assert.equal(theOrder(13), undefined)
    assert.equal(db.tables.addresses.find(({ id }) => id === 7).customer_id, 1)
})
