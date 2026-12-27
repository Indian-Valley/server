// Unit tests for how an order is sorted for printing, and what a card order was paid with, with
// stubbed Supabase and Stripe (no network or database).
const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const db = require('./fake_supabase')
const { stripe, payment, card } = require('./fake_stripe')

const menu = require('../services/menu_service.js')
const appData = require('../services/app_data_service.js')
const { addOrder } = require('../services/order_service.js')
const { receiptEmail } = require('../emails/receipt.js')

const settle = () => new Promise(resolve => setTimeout(resolve, 20)) // for what's done in the background
const order = changes => ({
    customer_name: 'Sam Lee', customer_id: 1, stripe_id: 'cus_1', items: [{ name: 'NAAN', quantity: 1, price: 3.25 }], subtotal: 21, service_fee: 0.5,
    total_price: 21.5, is_delivery: false, is_asap: true, target_time: '18:45', payment_method: 'CARD', ...changes
})

let version = 0
beforeEach(async () => {
    stripe.payments = []
    stripe.down = false
    db.failTable = null
    db.users = []
    db.tables = {
        customers: [], orders: [], notification_preferences: [], notifications: [], push_tokens: [],
        app_data: [{ data: 'Menu Version', value: ++version }, { data: 'Service Fee', value: 0.5 }],
        menu_categories: [
            { id: 1, name: 'Extras' }, { id: 2, name: 'Starters' }, { id: 5, name: 'Tandoori Dishes' }, { id: 12, name: 'Traditional Dishes' },
            { id: 14, name: 'Vegetable Dishes' }, { id: 15, name: 'English Dishes' }, { id: 17, name: 'Naan, Roti & Breads' }, { id: 19, name: 'Drinks' }
        ],
        menu_items: [
            { id: 509, name: 'POPADOM', price: 1.1, category: 1, options: [{ id: 1, prefix: 'PLAIN', price_modifier: '0' }] },
            { id: 517, name: 'CHICKEN TIKKA', price: 5.5, category: 2 },
            { id: 591, name: 'CHICKEN TIKKA', price: 9.5, category: 5 },
            { id: 595, name: 'TANDOORI CHICKEN (WHOLE)', price: 15.95, category: 5 },
            { id: 664, name: 'CURRY', price: 8.95, category: 12, options: [{ id: 1, prefix: 'CHICKEN', price_modifier: 0.55 }, { id: 8, prefix: 'VEGETABLE', price_modifier: 0 }] },
            { id: 687, name: 'BOMBAY ALOO ', price: 4.75, category: 14, options: [{ id: 1, suffix: '(SIDE)', price_modifier: 0 }, { id: 2, suffix: '(MAIN)', price_modifier: 3.2 }] },
            { id: 707, name: 'CHIPS', price: 3.5, category: 15 },
            { id: 710, name: 'COD & CHIPS', price: 7.95, category: 15 },
            { id: 736, name: 'NAAN', price: 3.25, category: 17 },
            { id: 761, name: 'SOFT DRINK CAN (330ml)', price: 1.75, category: 19, options: [{ id: 1, prefix: 'COCA COLA', price_modifier: 0 }] }
        ]
    }
    await appData.setAcceptingOrders(true) // also forgets the last test's app_data
})

// ── The menu ──

test('prices are in whole pence, with the option that was chosen', async () => {
    assert.equal(await menu.priceOf('664.1'), 950)
    assert.equal(await menu.priceOf('664.8'), 895)
    assert.equal(await menu.priceOf('687.2'), 795)
    assert.equal(await menu.priceOf(595), 1595)
    await assert.rejects(menu.priceOf(1), /isn't on the menu/)
})

test('a new price counts from when the menu version goes up, the same as on phones', async () => {
    assert.equal(await menu.priceOf(736), 325)
    db.tables.menu_items.find(({ id }) => id === 736).price = 3.5
    assert.equal(await menu.priceOf(736), 325)
    db.tables.app_data[0].value = ++version
    await appData.setAcceptingOrders(true)
    assert.equal(await menu.priceOf(736), 350)
    assert.equal((await menu.getMenuItems()).find(({ id }) => id === 736).price, 3.5)
})

test('dishes are always in the order of their ids, however the database gives them', async () => {
    const ids = db.tables.menu_items.map(({ id }) => id)
    db.tables.menu_items.push(...db.tables.menu_items.splice(0, 3)) // as it does once those three are changed
    assert.deepEqual((await menu.getMenuItems()).map(({ id }) => id), ids)
})

// ── Sections ──

const sections = async items => (await menu.sortIntoSections(items.map(item => typeof item === 'string' ? { name: item } : item)))
    .map(({ section, short_name, name }) => `${section ?? '-'}: ${short_name ?? name}`)

test('an order is split into sections, without repeating the section in the names', async () => {
    assert.deepEqual(await sections([
        'COCA COLA SOFT DRINK CAN (330ml)', 'NAAN', 'CHICKEN TIKKA (TANDOORI DISHES)', 'BOMBAY ALOO (MAIN)', 'CHICKEN CURRY', 'CHIPS',
        'BOMBAY ALOO (SIDE)', 'COD & CHIPS', 'CHICKEN TIKKA (STARTERS)', 'TANDOORI CHICKEN (WHOLE)', 'PLAIN POPADOM'
    ]), [
        'EXTRAS: PLAIN POPADOM', 'STARTERS: CHICKEN TIKKA', 'SIDES: CHIPS', 'SIDES: BOMBAY ALOO', 'MAINS: CHICKEN TIKKA', 'MAINS: BOMBAY ALOO',
        'MAINS: CHICKEN CURRY', 'MAINS: COD & CHIPS', 'MAINS: TANDOORI CHICKEN (WHOLE)', 'RICE & BREADS: NAAN', 'DRINKS: COCA COLA SOFT DRINK CAN (330ml)'
    ])
})

test('the id is used when there is one, so it still works after a dish is renamed', async () => {
    assert.deepEqual(await sections([{ id: '591', name: 'OLD NAME' }, { id: 517, name: 'OLD NAME' }]), ['STARTERS: CHICKEN TIKKA', 'MAINS: CHICKEN TIKKA'])
})

test('anything not recognised goes last, as it was, rather than in a section that may be wrong', async () => {
    assert.deepEqual(await sections(['CHICKEN TIKKA', 'MYSTERY DISH', 'NAAN']), ['RICE & BREADS: NAAN', '-: CHICKEN TIKKA', '-: MYSTERY DISH'])
})

test('an order still goes through if the menu can\'t be loaded', async () => {
    db.failTable = 'menu_items'
    const { items } = await addOrder(order({ payment_method: 'CASH' }))
    assert.deepEqual(items, [{ name: 'NAAN', quantity: 1, price: 3.25 }])
})

// ── What it was paid with ──

const paidWith = async () => (await addOrder(order())).other['Payment']

test('a card order remembers the card, and the payment remembers the order', async () => {
    stripe.payments = [payment('pi_1')]
    const placed = await addOrder(order())
    await settle()
    assert.deepEqual(placed.other['Payment'], { method: 'Visa', last4: '4242', amount: 21.5 })
    assert.equal(stripe.payments[0].metadata.order_id, String(placed.id))
    assert.equal(stripe.payments[0].description, `Order #${placed.id}`)
})

test('Apple Pay, Klarna and Revolut Pay are named too', async () => {
    stripe.payments = [payment('pi_1', { paidWith: card('mastercard', '5555', 'apple_pay') })]
    assert.deepEqual(await paidWith(), { method: 'Mastercard', last4: '5555', wallet: 'Apple Pay', amount: 21.5 })
    stripe.payments = [payment('pi_1', { paidWith: { type: 'klarna', klarna: {} } })]
    assert.deepEqual(await paidWith(), { wallet: 'Klarna', amount: 21.5 })
    stripe.payments = [payment('pi_1', { paidWith: { type: 'revolut_pay', revolut_pay: { funding: { type: null } } } })]
    assert.deepEqual(await paidWith(), { wallet: 'Revolut Pay', amount: 21.5 })
    stripe.payments = [payment('pi_1', { paidWith: { type: 'revolut_pay', revolut_pay: { funding: { type: 'card', card: { brand: 'visa', last4: '1111' } } } } })]
    assert.deepEqual(await paidWith(), { method: 'Visa', last4: '1111', wallet: 'Revolut Pay', amount: 21.5 })
})

test('a card order is refused if nothing was paid', async () => {
    stripe.payments = [
        payment('pi_1', { status: 'requires_payment_method' }), // they closed the payment sheet
        payment('pi_2', { metadata: { order_id: '12' } }), // for an earlier order
        payment('pi_3', { customer: 'cus_2' }) // somebody else's
    ]
    await assert.rejects(addOrder(order()), /could not find your payment/)
    await assert.rejects(addOrder(order({ stripe_id: null })), /could not find your payment/)
    assert.equal(db.tables.orders.length, 0)
})

test('one payment is only good for one order', async () => {
    stripe.payments = [payment('pi_1')]
    await addOrder(order())
    await settle()
    await assert.rejects(addOrder(order()), /could not find your payment/)
})

test('if Stripe can\'t be reached, the order goes through without the card details', async () => {
    stripe.down = true
    assert.equal(await paidWith(), undefined)
    assert.equal(db.tables.orders.length, 1)
})

test('the emailed receipt says what it was paid with', () => {
    const email = Payment => receiptEmail({ ...order(), id: 7, other: { Payment }, created_at: '2026-12-25T17:00:00Z' }, 'Sam', null).html
    assert.ok(email({ method: 'Visa', last4: '4242' }).includes('Paid with Visa ending 4242.'))
    assert.ok(email({ method: 'Visa', last4: '4242', wallet: 'Apple Pay' }).includes('Paid with Apple Pay (Visa ending 4242).'))
    assert.ok(email({ wallet: 'Klarna' }).includes('Paid with Klarna.'))
    assert.ok(email(undefined).includes('Paid online.'))
})
