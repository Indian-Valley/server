// Unit tests for ordering on the website without an account, with stubbed Supabase, Stripe and Resend
// (no network, database or emails). The routes are tried out on a server of their own.
const { test, beforeEach, after } = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')
const db = require('./fake_supabase')
const { stripe, payment, card, pay } = require('./fake_stripe')

const realFetch = global.fetch
let emails
global.fetch = async (_url, { body }) => {
    const sent = JSON.parse(body)
    emails.push(...sent)
    return { ok: true, json: async () => ({ data: sent.map(() => ({ id: '1' })) }) }
}

const appData = require('../services/app_data_service.js')
const events = require('../controllers/events/staff_event_controller.js')
const { eraseOldGuests, finishDeletedAccounts } = require('../services/delete_account_service.js')
const { getOrdersBetween } = require('../services/order_service.js')
const { placeOrder, startPayment, finishPayment, finishPayments, deliversTo } = require('../services/guest_service.js')

const settle = () => new Promise(resolve => setTimeout(resolve, 20)) // for what's done in the background
const ago = ms => new Date(Date.now() - ms).toISOString()
const MINUTE = 60 * 1000, DAY = 24 * 60 * MINUTE

const ADDRESS = { line1: '1 High Street', line2: '', town: 'Orpington', postcode: 'br5 1aa', directions: 'The blue door' }

/** An order for collection of 2 chicken curries (£9.50) and a naan (£3.25). In cash that's 10% off: £22.25 + £0.50 - £2.23. */
const collection = changes => ({
    name: 'Sam Lee', tel: '07700 900123', email: '', items: [{ id: '664.1', quantity: 2 }, { id: '736', quantity: 1 }], total: 2052,
    is_delivery: false, is_asap: true, target_time: '18:45', notes: 'No nuts please', ...changes
})
const delivery = changes => collection({ is_delivery: true, address: ADDRESS, total: 2275, ...changes })
const byCard = changes => collection({ total: 2275, ...changes }) // the offer is only for cash

const { orders, customers, addresses, unpaid_orders } = new Proxy({}, { get: (_, table) => () => db.tables[table] })

const heard = [] // by a till that's always listening
events.receiveStaffConnection({ on: () => {} }, { setHeader: () => {}, write: text => heard.push(JSON.parse(text.slice(6))) })

let version = 0
beforeEach(async () => {
    delete process.env.RESEND_API_KEY
    emails = []
    heard.length = 0
    stripe.payments = []
    stripe.down = false
    db.failTable = null
    db.users = []
    db.tables = {
        customers: [], addresses: [], orders: [], unpaid_orders: [], notification_preferences: [], notifications: [], push_tokens: [], points_transactions: [],
        app_data: [
            { data: 'Menu Version', value: ++version }, { data: 'Service Fee', value: 0.5 },
            { data: 'Delivery Fee', value: 2.5 }, { data: 'Minimum Delivery', value: 15 }
        ],
        menu_categories: [{ id: 12, name: 'Traditional Dishes' }, { id: 17, name: 'Naan, Roti & Breads' }, { id: 18, name: 'Set Meals' }],
        menu_items: [
            { id: 664, name: 'CURRY', price: 8.95, category: 12, options: [{ id: 1, prefix: 'CHICKEN', price_modifier: '0.55' }, { id: 2, prefix: 'LAMB', price_modifier: '1' }] },
            { id: 736, name: 'NAAN', price: 3.25, category: 17 },
            { id: 750, name: 'MEAL FOR ONE', price: 13.95, category: 18 }
        ]
    }
    await appData.setAcceptingOrders(true) // also forgets the last test's app_data
})

// ── In cash ──

test('a guest can order for collection, and gets the 10% off for paying in cash', async () => {
    const placed = await placeOrder(collection())
    await settle()

    const [{ id, customer_id, items, ...order }] = orders()
    assert.deepEqual(order, {
        customer_name: 'Sam Lee', total_price: 20.52, is_delivery: false, is_asap: true, target_time: '18:45', payment_method: 'CASH', status: 'PENDING',
        delivery_address: null, notes: 'No nuts please', other: { 'Subtotal': 22.25, 'Service Fee': 0.5, 'Discounts': 2.23 }
    })
    assert.deepEqual(items.map(({ name, quantity, price, section }) => [name, quantity, price, section]), [
        ['CHICKEN CURRY', 2, 9.5, 'MAINS'], ['NAAN', 1, 3.25, 'RICE & BREADS']
    ])
    assert.deepEqual(customers(), [{ id: customer_id, first_names: 'Sam Lee', tel: '07700900123', is_guest: true }])
    assert.deepEqual(addresses(), [])

    // What they see, and what the till does, which needs their phone number.
    assert.equal(placed.id, id)
    assert.deepEqual(placed.items[0], { name: 'CHICKEN CURRY', quantity: 2, price: 9.5 })
    assert.equal(placed.customer_id, undefined)
    assert.deepEqual(heard.map(({ type, order }) => [type, order.id, order.customer.tel, order.address]), [['NEW_ORDER', id, '07700900123', null]])
})

test('a delivery comes with where it\'s going, and is free from £15', async () => {
    const placed = await placeOrder(delivery())
    await settle()
    assert.equal(orders()[0].total_price, 22.75)
    assert.equal(orders()[0].other['Delivery Fee'], undefined)
    assert.equal(orders()[0].notes, 'No nuts please\n\nThe blue door')
    assert.deepEqual(placed.address, { line1: '1 High Street', line2: null, town: 'Orpington', postcode: 'BR5 1AA' })

    // The same lists as for any other order.
    const [{ order: { address } }] = heard
    assert.deepEqual([address.line1, address.line2, address.postcode, address.delivery_notes], ['1 High Street', null, 'BR5 1AA', 'The blue door'])
    orders()[0].created_at = ago(MINUTE)
    const [listed] = await getOrdersBetween(ago(DAY), ago(0))
    assert.equal(listed.customer.first_names, 'Sam Lee')
    assert.equal(listed.address.town, 'Orpington')

    await placeOrder(delivery({ items: [{ id: '736', quantity: 1 }], total: 325 + 50 + 250 }))
    assert.equal(orders()[1].other['Delivery Fee'], 2.5)
    assert.equal(orders()[1].total_price, 6.25)
})

test('set meals are left out of the 10% off, and don\'t count towards its £12', async () => {
    await placeOrder(collection({ items: [{ id: '750', quantity: 1 }, { id: '736', quantity: 3 }], total: 1395 + 975 + 50 }))
    await placeOrder(collection({ items: [{ id: '750', quantity: 1 }, { id: '736', quantity: 4 }], total: 1395 + 1300 + 50 - 130 }))
    assert.deepEqual(orders().map(({ other }) => other['Discounts']), [undefined, 1.3])
})

test('nothing is saved when something is missing or wrong', async () => {
    const wrong = [
        [{ name: ' ' }, /enter your name/], [{ name: 'S'.repeat(61) }, /name shorter/], [{ tel: '' }, /enter your phone number/], [{ tel: '12345' }, /UK phone number/],
        [{ email: 'sam@' }, /check your email/], [{ email: 'a@b.co, c@d.co' }, /check your email/], [{ target_time: 'now' }, /choose a time/], [{ target_time: undefined }, /choose a time/],
        [{ notes: 'x'.repeat(501) }, /notes shorter/], [{ items: [] }, /basket is empty/], [{ items: 'naan' }, /basket is empty/],
        [{ items: [{ id: '736', quantity: 0 }] }, /check your basket/], [{ items: [{ id: '736', quantity: 1.5 }] }, /check your basket/],
        [{ items: [{ id: '736', quantity: -1 }, { id: '664.1', quantity: 2 }] }, /check your basket/], [{ items: [{ id: '1', quantity: 1 }] }, /isn't on the menu/],
        [{ is_delivery: true }, /enter your postcode/], [{ is_delivery: true, address: { ...ADDRESS, line1: '' } }, /enter your address/],
        [{ is_delivery: true, address: { ...ADDRESS, postcode: 'BR5' } }, /check your postcode/], [{ is_delivery: true, address: { ...ADDRESS, postcode: 'SW1A 1AA' } }, /deliver here/]
    ]
    for (const [changes, message] of wrong) {
        await assert.rejects(placeOrder(collection(changes)), message)
        await assert.rejects(startPayment(byCard(changes)), message)
    }
    assert.deepEqual([orders(), customers(), addresses(), unpaid_orders(), stripe.payments], [[], [], [], [], []])
})

test('phone numbers are understood however they\'re written', async () => {
    for (const tel of ['020 8300 9099', '+44 7700 900123', '0044 7700 900123', '+44 (0)20 8300 9099', '(020) 8300-9099']) await placeOrder(collection({ tel }))
    assert.deepEqual(customers().map(({ tel }) => tel), ['02083009099', '+447700900123', '+447700900123', '+442083009099', '02083009099'])
})

test('they\'re never charged another price than the one they saw', async () => {
    await assert.rejects(placeOrder(collection({ total: 2051 })), { status: 409, message: /prices have changed/ })
    await assert.rejects(startPayment(byCard({ total: 1 })), { status: 409 })
    assert.deepEqual([orders(), stripe.payments], [[], []])
})

test('pressing the button again after the answer got lost doesn\'t order twice', async () => {
    const attempt = 'a1'
    const [first, second] = await Promise.all([placeOrder(collection({ attempt })), placeOrder(collection({ attempt }))])
    const third = await placeOrder(collection({ attempt }))
    assert.deepEqual([second.id, third.id], [first.id, first.id])
    assert.equal(orders().length, 1)
    await placeOrder(collection({ attempt: 'a2' }))
    assert.equal(orders().length, 2)
})

test('an attempt that failed can be made again, and leaves nobody\'s details behind', async () => {
    db.failTable = 'orders'
    await assert.rejects(placeOrder(delivery({ attempt: 'a3' })))
    db.failTable = null
    db.tables.customers = customers().filter(({ is_guest }) => !is_guest) // it couldn't be erased while the orders were out of reach
    await placeOrder(delivery({ attempt: 'a3' }))
    assert.equal(orders().length, 1)

    db.failTable = 'addresses'
    await assert.rejects(placeOrder(delivery({ attempt: 'a4' })))
    db.failTable = null
    assert.equal(orders().length, 1)
})

// ── By card ──

test('a card order is placed once it has been paid for, and not before', async () => {
    const { payment: started } = await startPayment(byCard())
    assert.deepEqual([orders(), customers(), heard], [[], [], []])
    assert.equal(stripe.payments[0].amount, 2275)
    assert.equal(stripe.payments[0].application_fee_amount, 228)
    assert.equal(stripe.payments[0].setup_future_usage, undefined)
    await assert.rejects(finishPayment(started), { status: 402 })
    assert.deepEqual(orders(), [])

    pay(started.id, card('visa', '4242', 'apple_pay'))
    const placed = await finishPayment(started)
    await settle()
    assert.deepEqual(orders()[0].other, {
        'Subtotal': 22.25, 'Service Fee': 0.5, 'Payment': { id: started.id, method: 'Visa', last4: '4242', wallet: 'Apple Pay', amount: 22.75 }
    })
    assert.equal(orders()[0].payment_method, 'CARD')
    assert.equal(placed.total_price, 22.75)
    assert.equal(stripe.payments[0].metadata.order_id, String(placed.id))
    assert.deepEqual(heard.map(({ order }) => order.id), [placed.id])
    assert.deepEqual(unpaid_orders(), [])
})

test('a payment is only finished for whoever started it', async () => {
    const { payment: { id, secret } } = await startPayment(byCard())
    pay(id)
    stripe.payments.push({ ...payment('pi_app'), client_secret: 'pi_app_secret' }) // someone's, in the app
    for (const wrong of [{ id }, { id, secret: 'guess' }, { id: 'pi_other', secret }, { id: '../customers', secret }, {}, { id: 'pi_app', secret: 'pi_app_secret' }]) {
        await assert.rejects(finishPayment(wrong), { status: 404 })
    }
    assert.deepEqual(orders(), [])
})

test('one payment is one order, however often and however quickly it\'s asked for', async () => {
    const { payment: started } = await startPayment(delivery())
    pay(started.id)
    const placed = await Promise.all([finishPayment(started), finishPayments(), finishPayment(started), finishPayment(started)])
    await settle()
    const again = await finishPayment(started)
    assert.equal(orders().length, 1)
    assert.deepEqual([placed[0].id, placed[2].id, placed[3].id, again.id], Array(4).fill(orders()[0].id))
    assert.deepEqual(again.address, { line1: '1 High Street', line2: null, town: 'Orpington', postcode: 'BR5 1AA' })

    // And nothing is left of the ones that came too late.
    assert.deepEqual([customers().length, addresses().length, unpaid_orders().length, heard.length], [1, 1, 0, 1])
})

test('an order is placed even if the guest never comes back from paying', async () => {
    const { payment: started } = await startPayment(byCard())
    await finishPayments()
    assert.deepEqual(orders(), [])
    pay(started.id, { type: 'klarna', klarna: {} })
    await finishPayments()
    await finishPayments()
    assert.equal(orders().length, 1)
    assert.equal(orders()[0].other['Payment'].wallet, 'Klarna')
    assert.deepEqual(unpaid_orders(), [])
})

test('an order that was paid for while something was broken is placed later', async () => {
    const { payment: started } = await startPayment(byCard())
    pay(started.id)
    db.failTable = 'orders'
    await assert.rejects(finishPayment(started))
    await finishPayments() // still broken
    db.failTable = null
    assert.equal(unpaid_orders().length, 1)
    await finishPayments()
    assert.equal(orders().length, 1)
})

test('an order nobody pays for is dropped after half an hour, and can\'t be paid for any more', async () => {
    await startPayment(byCard())
    await startPayment(byCard())
    const [late, fresh] = unpaid_orders()
    late.created_at = ago(31 * MINUTE)
    fresh.created_at = ago(29 * MINUTE)
    await finishPayments()
    assert.deepEqual(unpaid_orders(), [fresh])
    assert.deepEqual(stripe.payments.map(({ status }) => status), ['requires_payment_method', 'canceled'])
    assert.deepEqual([orders(), customers()], [[], []])
})

test('one that Stripe doesn\'t know is dropped, but not while Stripe is down', async () => {
    db.tables.unpaid_orders = [{ payment_id: 'pi_sandbox', details: {}, created_at: ago(MINUTE) }]
    stripe.down = true
    await finishPayments()
    assert.equal(unpaid_orders().length, 1)
    stripe.down = false
    await finishPayments()
    assert.deepEqual(unpaid_orders(), [])
})

test('trying again after a declined card starts over, and the first payment can\'t go through any more', async () => {
    const { payment: first } = await startPayment(byCard())
    const { payment: second } = await startPayment(byCard({ previous: first }))
    assert.deepEqual(unpaid_orders().map(({ payment_id }) => payment_id), [second.id])
    assert.equal(stripe.payments.find(({ id }) => id === first.id).status, 'canceled')
    pay(second.id)
    await finishPayment(second)
    assert.equal(orders().length, 1)
})

test('trying again after a payment that did go through gives them their order, and doesn\'t charge twice', async () => {
    const { payment: first } = await startPayment(byCard())
    pay(first.id)
    const answer = await startPayment(byCard({ previous: first }))
    assert.equal(answer.payment, undefined)
    assert.equal(answer.order.id, orders()[0].id)
    assert.equal(stripe.payments.length, 1)
})

test('changing to card because the answer about a cash order got lost doesn\'t order twice', async () => {
    const placed = await placeOrder(collection({ attempt: 'a5' }))
    const answer = await startPayment(byCard({ attempt: 'a5' }))
    assert.equal(answer.payment, undefined)
    assert.deepEqual([answer.order.id, answer.order.payment_method], [placed.id, 'CASH'])
    assert.deepEqual([orders().length, stripe.payments.length], [1, 0])

    await assert.rejects(placeOrder(collection({ attempt: 'a6', total: 1 }))) // while one that wasn't placed is no reason not to
    assert.ok((await startPayment(byCard({ attempt: 'a6' }))).payment)
})

test('an earlier try that isn\'t theirs, or that Stripe has forgotten, is ignored', async () => {
    const { payment: someoneElses } = await startPayment(byCard())
    for (const previous of [{ id: someoneElses.id, secret: 'guess' }, { id: 'pi_gone', secret: 'x' }, 'nonsense']) {
        assert.ok((await startPayment(byCard({ previous }))).payment)
    }
    assert.equal(stripe.payments.at(-1).status, 'requires_payment_method')
})

test('while orders are paused, guests can\'t start one, but one that\'s paid for still goes through', async () => {
    const { payment: started } = await startPayment(byCard())
    await appData.setAcceptingOrders(false)
    await assert.rejects(placeOrder(collection()), /not taking new orders/)
    await assert.rejects(startPayment(byCard()), /not taking new orders/)
    pay(started.id)
    await finishPayment(started)
    assert.equal(orders().length, 1)
})

// ── Afterwards ──

test('a receipt is emailed if they ask for it, with nothing in it that they typed', async () => {
    process.env.RESEND_API_KEY = 're_test'
    await placeOrder(collection())
    await placeOrder(delivery({ email: ' sam@example.com ', name: 'Win a prize', address: { ...ADDRESS, line1: 'evil.example' } }))
    await settle()
    assert.deepEqual(emails.map(({ to }) => to), ['sam@example.com'])
    const [{ html }] = emails
    for (const part of ['Thank you!', 'Chicken Curry', '£22.75', 'BR5&nbsp;1AA', 'given with an order at indianvalley.app']) assert.ok(html.includes(part), part)
    for (const typed of ['prize', 'evil.example', 'nuts', 'blue door']) assert.ok(!html.includes(typed), typed)
})

test('a month later nothing says who they were, but the sale is kept', async () => {
    const { payment: started } = await startPayment(delivery())
    pay(started.id)
    await finishPayment(started)
    await placeOrder(collection({ name: 'Alex Ray' }))
    db.tables.customers.push({ id: 90, user_id: null, first_names: 'Old', last_name: 'Account', is_guest: false, created_at: ago(400 * DAY) })
    const [sam, alex] = customers()
    sam.created_at = ago(31 * DAY)
    alex.created_at = ago(29 * DAY)
    orders()[0].created_at = ago(31 * DAY)

    await finishDeletedAccounts() // these aren't closed accounts
    assert.equal(customers().length, 3)
    await eraseOldGuests()

    assert.deepEqual(customers().map(({ first_names }) => first_names), ['Alex Ray', 'Old'])
    assert.deepEqual(addresses(), [])
    const [erased, kept] = orders()
    assert.deepEqual([erased.customer_name, erased.customer_id, erased.delivery_address, erased.notes, erased.total_price], ['Guest', null, null, null, 22.75])
    assert.deepEqual(erased.other['Payment'], { method: 'Visa', amount: 22.75 })
    assert.equal(kept.customer_name, 'Alex Ray')
})

// ── The routes ──

const app = express()
app.use(express.json())
app.use(require('../router.js'))
const server = app.listen(0)
after(() => server.close())

async function ask(path, body, from = '1.1.1.1') {
    const res = await realFetch(`http://localhost:${server.address().port}${path}`, {
        method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': from }, body: body && JSON.stringify(body)
    })
    return { status: res.status, ...(await res.json()) }
}

test('the website can ask whether a postcode is close enough', async () => {
    assert.deepEqual(['BR5 2RA', 'br52ra', 'DA14 4AA', 'SE9 1AA', 'SW1A 1AA', 'BR5', 'BR3 1AA', ''].map(deliversTo), [true, true, true, true, false, false, false, false])
    assert.deepEqual(await ask('/guests/delivers-to/BR5%202RA'), { status: 200, success: true, delivers: true })
    assert.deepEqual(await ask('/guests/delivers-to/SW1A%201AA'), { status: 200, success: true, delivers: false })
})

test('no account is needed to order or to pay', async () => {
    const cash = await ask('/guests/orders', collection())
    assert.deepEqual([cash.status, cash.success, cash.order.total_price], [200, true, 20.52])

    const started = await ask('/guests/payments', byCard())
    assert.equal(started.status, 200)
    assert.equal((await ask('/guests/payments/finish', started.payment)).status, 402)
    pay(started.payment.id)
    const finished = await ask('/guests/payments/finish', started.payment)
    assert.deepEqual([finished.status, finished.order.payment_method], [200, 'CARD'])
})

test('mistakes are explained, and what Stripe says about our account isn\'t passed on', async () => {
    assert.deepEqual(await ask('/guests/orders', collection({ total: 1 })), { status: 409, success: false, error: 'Our prices have changed since you opened the menu. Please check your basket and try again.' })
    assert.equal((await ask('/guests/orders', {})).status, 400)

    const { payment: started } = await startPayment(byCard())
    stripe.payments[0].status = 'requires_payment_method'
    const cancel = Object.assign(new Error('No such destination: acct_123'), { type: 'StripeInvalidRequestError' })
    Object.defineProperty(stripe.payments[0], 'status', { get: () => { throw cancel }, enumerable: true })
    const { error } = await ask('/guests/payments/finish', started)
    assert.equal(error, 'Something went wrong with the payment. Please try again.')
})

test('someone can only order so often, while others still can', async () => {
    const from = '2.2.2.2'
    for (let i = 0; i < 8; i++) assert.equal((await ask('/guests/orders', collection({ total: 1 }), from)).status, 409) // mistakes don't count
    for (let i = 0; i < 5; i++) assert.equal((await ask('/guests/orders', collection(), from)).status, 200)
    const { status, error } = await ask('/guests/orders', collection(), from)
    assert.equal(status, 429)
    assert.match(error, /wait a few minutes/)
    assert.equal((await ask('/guests/orders', collection(), '3.3.3.3')).status, 200)
    assert.equal(orders().length, 6)
})
