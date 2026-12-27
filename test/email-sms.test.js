// Unit tests for receipts, texts, offers and the preferences behind them, with stubbed Supabase,
// Resend and The SMS Works (nothing is sent).
const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const db = require('./fake_supabase')
require('./fake_stripe')

let emails, texts, emailDown, textsDown
global.fetch = async (url, { body, headers }) => {
    const sent = JSON.parse(body)
    if (url.includes('resend.com')) {
        if (emailDown) return { ok: false, json: async () => ({ message: 'daily quota exceeded' }) }
        assert.equal(headers.Authorization, 'Bearer re_test')
        emails.push(...sent)
        return { ok: true, json: async () => ({ data: sent.map(() => ({ id: '1' })) }) }
    }
    if (url.includes('thesmsworks.co.uk')) {
        if (textsDown) return { ok: false, json: async () => ({ message: 'no credits' }) }
        assert.equal(headers.Authorization, 'jwt-test')
        texts.push(...(sent.messages ?? [sent]))
        return { ok: true, json: async () => ({}) }
    }
    return { json: async () => ({ data: [] }) } // Expo
}

const { broadcast, getAudience } = require('../services/notification_service.js')
const { getPreferences, savePreferences } = require('../services/preference_service.js')
const { deleteCustomer } = require('../services/customer_service.js')
const { toMobile } = require('../services/sms_service.js')
const { receiptEmail } = require('../emails/receipt.js')
const stopOffers = require('../controllers/stop_offers.js')
const orders = require('../services/order_service.js')

const settle = () => new Promise(resolve => setTimeout(resolve, 20)) // for what's sent in the background
const preferences = (customer_id, chosen) => ({
    customer_id, email_orders: true, email_offers: false, sms_orders: false, sms_offers: false, unsubscribe_code: `code${customer_id}`, ...chosen
})
const newOrder = {
    customer_name: 'Sam Lee', customer_id: 1, items: [{ name: 'KING PRAWN KORMA', quantity: 2, price: 10.5 }],
    subtotal: 21, service_fee: 0.5, total_price: 21.5, is_delivery: true, delivery_address: 5, is_asap: true, target_time: '18:45', payment_method: 'CASH'
}
const post = { category: 'promo', title: 'Half price', message: 'Tonight only' }

beforeEach(() => {
    process.env.RESEND_API_KEY = 're_test'
    process.env.SMS_WORKS_TOKEN = 'jwt-test'
    process.env.RENDER_EXTERNAL_URL = 'https://server.test'
    emails = []
    texts = []
    emailDown = textsDown = false
    db.failTable = null
    db.users = [{ id: 'a', email: 'sam@example.com' }, { id: 'b', email: 'alex@example.com' }]
    db.tables = {
        customers: [
            { id: 1, user_id: 'a', first_names: 'Sam', tel: '07700 900123' },
            { id: 2, user_id: 'b', first_names: 'Alex', tel: '020 8300 9099' }
        ],
        addresses: [{ id: 5, customer_id: 1, line1: '1 High Street', town: 'Orpington', postcode: 'BR5 1AA' }],
        orders: [{ id: 1, status: 'PENDING', customer_id: 1, payment_method: 'CASH', total_price: 21.5, created_at: '2026-12-25T17:00:00Z' }],
        notification_preferences: [],
        notifications: [],
        push_tokens: [],
        app_data: []
    }
})

// ── Receipts ──

test('an order emails its receipt, without the customer having chosen anything', async () => {
    await orders.addOrder(newOrder)
    await settle()
    assert.equal(emails.length, 1)
    assert.equal(emails[0].to, 'sam@example.com')
    assert.equal(emails[0].from, 'Indian Valley <orders@indianvalley.app>')
    for (const part of ['Sam', 'King Prawn Korma', '£21.00', '£21.50', '1 High Street', 'around 18:45']) assert.ok(emails[0].html.includes(part), part)
})

test('no receipt for customers who turned them off, or when email is not set up', async () => {
    db.tables.notification_preferences = [preferences(1, { email_orders: false })]
    await orders.addOrder(newOrder)
    await settle()
    db.tables.notification_preferences = []
    delete process.env.RESEND_API_KEY
    await orders.addOrder(newOrder)
    await settle()
    assert.equal(emails.length, 0)
})

test('an order still goes through when its receipt can\'t be sent', async () => {
    emailDown = true
    assert.ok((await orders.addOrder(newOrder)).id)
    emailDown = false
    db.failTable = 'notification_preferences'
    assert.ok((await orders.addOrder(newOrder)).id)
    await settle()
    assert.equal(emails.length, 0)
})

test('a receipt shows typed text as text, never as part of the page', async () => {
    const { html } = receiptEmail({ ...newOrder, id: 7, other: {}, created_at: '2026-12-25T17:00:00Z', notes: '<img src=x>\nNo "nuts"' }, '<b>Sam</b>', null)
    assert.ok(!html.includes('<img src=x>') && !html.includes('<b>Sam</b>'))
    assert.ok(html.includes('&#60;img src=x&#62;<br>No &#34;nuts&#34;'))
})

test('a receipt says when an order is for tomorrow, by the clock in London', async () => {
    const due = (created_at, target_time) => receiptEmail({ ...newOrder, id: 7, other: {}, created_at, target_time }, 'Sam', null).html.match(/<b>(around .*?)<\/b>/)[1]
    assert.equal(due('2026-12-25T23:30:00Z', '17:00:00'), 'around 17:00 tomorrow')
    assert.equal(due('2026-12-26T00:30:00Z', '17:00:00'), 'around 17:00')
    assert.equal(due('2026-07-01T17:30:00Z', '18:15:00'), 'around 18:15 tomorrow') // 18:30 in London
})

// ── Texts about orders ──

test('customers who asked for texts get one when their order is on its way, and only one', async () => {
    db.tables.notification_preferences = [preferences(1, { sms_orders: true })]
    await orders.updateOrderStatus(1, { status: 'DELIVERING' })
    await orders.updateOrderStatus(1, { status: 'DELIVERING' })
    await orders.updateOrderStatus(1, { status: 'COMPLETED' })
    await settle()
    assert.deepEqual(texts.map(t => [t.destination, t.content]), [['447700900123', 'Indian Valley: Your order #1 is on its way! Please have £21.50 ready.']])
    assert.equal(db.tables.notifications.length, 2)
})

test('no texts for customers who didn\'t ask, or without a mobile number', async () => {
    await orders.updateOrderStatus(1, { status: 'DELIVERING' })
    db.tables.notification_preferences = [preferences(2, { sms_orders: true })]
    db.tables.orders.push({ id: 2, status: 'PENDING', customer_id: 2 })
    await orders.updateOrderStatus(2, { status: 'READY TO COLLECT' })
    await settle()
    assert.equal(texts.length, 0)
})

test('an unknown order is still refused', async () => {
    await assert.rejects(orders.updateOrderStatus(99, { status: 'DELIVERING' }), /No order found/)
})

test('only UK mobile numbers can be texted, however they are written', () => {
    for (const tel of ['07700 900123', '+44 7700 900123', '0044 7700-900123', '+44 (0)7700 900123']) assert.equal(toMobile(tel), '447700900123')
    for (const tel of ['020 8300 9099', '07000 900123', '+1 212 555 0100', '', null]) assert.equal(toMobile(tel), null)
})

// ── Offers ──

test('offers only reach customers who asked, only when staff choose to, each with their own link', async () => {
    db.tables.notification_preferences = [preferences(1, { email_offers: true, sms_offers: true }), preferences(2)]
    assert.deepEqual(await getAudience(), { email: 1, sms: 1, mostEmails: 50 })

    assert.deepEqual(await broadcast(post), { customers: 2, pushed: 0, emailed: 0, texted: 0 })
    assert.equal(emails.length + texts.length, 0)

    assert.deepEqual(await broadcast({ ...post, email: true, sms: true }), { customers: 2, pushed: 0, emailed: 1, texted: 1 })
    assert.equal(emails[0].to, 'sam@example.com')
    assert.equal(emails[0].subject, 'Half price')
    assert.equal(emails[0].headers['List-Unsubscribe'], '<https://server.test/stop/email/code1>')
    assert.ok(emails[0].html.includes('href="https://server.test/stop/email/code1"'))
    assert.equal(texts[0].content, 'Indian Valley: Half price\nTonight only\nStop texts: https://server.test/stop/sms/code1')
})

test('a post that would use up the email plan is refused before anyone gets it', async () => {
    db.tables.notification_preferences = Array.from({ length: 51 }, (_, i) => preferences(i + 1, { email_offers: true }))
    await assert.rejects(broadcast({ ...post, email: true }), /51 customers/)
    assert.equal(db.tables.notifications.length + emails.length, 0)
})

test('letters that would double the price of a text are swapped or left out', async () => {
    db.tables.notification_preferences = [preferences(1, { sms_offers: true })]
    await broadcast({ ...post, title: '½ price — “curry” night 🎉', message: 'It’s £5 off…', sms: true })
    assert.ok(texts[0].content.startsWith('Indian Valley: 1/2 price - "curry" night \nIt\'s £5 off...\n'), texts[0].content)
})

test('when a service is down, posting still works and says nothing went out that way', async () => {
    db.tables.notification_preferences = [preferences(1, { email_offers: true, sms_offers: true })]
    emailDown = textsDown = true
    assert.deepEqual(await broadcast({ ...post, email: true, sms: true }), { customers: 2, pushed: 0, emailed: 0, texted: 0 })
})

test('services that are not set up are not offered to staff', async () => {
    delete process.env.RESEND_API_KEY
    delete process.env.SMS_WORKS_TOKEN
    assert.deepEqual(await getAudience(), { email: null, sms: null, mostEmails: 50 })
    assert.deepEqual(await broadcast({ ...post, email: true, sms: true }), { customers: 2, pushed: 0, emailed: 0, texted: 0 })
})

// ── Preferences ──

test('marketing and texts start off, and saving one preference leaves the others', async () => {
    assert.deepEqual(await getPreferences(1), { email_orders: true, email_offers: false, sms_orders: false, sms_offers: false })
    await savePreferences(1, { email_offers: true, customer_id: 2, unsubscribe_code: 'mine', sms_offers: 'yes' })
    assert.deepEqual(await savePreferences(1, { sms_orders: true }), { email_orders: true, email_offers: true, sms_orders: true, sms_offers: false })
    assert.equal(db.tables.notification_preferences.length, 1)
    assert.equal(db.tables.notification_preferences[0].customer_id, 1)
    assert.equal(db.tables.notification_preferences[0].unsubscribe_code, undefined)
    await assert.rejects(savePreferences(1, { nope: true }))
})

test('deleting an account removes its preferences', async () => {
    db.tables.notification_preferences = [preferences(1, { sms_offers: true }), preferences(2)]
    await deleteCustomer('a')
    assert.deepEqual(db.tables.notification_preferences.map(p => p.customer_id), [2])
})

// ── The link that stops offers ──

const visit = async (handler, channel, code) => {
    const res = { statusCode: 200, status(status) { this.statusCode = status; return this }, send(html) { this.html = html; return this } }
    await handler({ params: { channel, code } }, res)
    return res
}

test('opening a stop link only asks; pressing the button stops that kind of offer and nothing else', async () => {
    db.tables.notification_preferences = [preferences(1, { email_offers: true, sms_offers: true, sms_orders: true }), preferences(2, { email_offers: true })]
    assert.match((await visit(stopOffers.askToStop, 'email', 'code1')).html, /Stop offers by email\?/)
    assert.equal(db.tables.notification_preferences[0].email_offers, true)

    assert.equal((await visit(stopOffers.stop, 'email', 'code1')).statusCode, 200)
    const [sam, alex] = db.tables.notification_preferences
    assert.deepEqual([sam.email_offers, sam.sms_offers, sam.sms_orders, sam.email_orders, alex.email_offers], [false, true, true, true, true])
})

test('stop links that make no sense change nothing', async () => {
    db.tables.notification_preferences = [preferences(1, { email_offers: true })]
    for (const [channel, code] of [['email', 'wrong'], ['push', 'code1'], ['constructor', 'code1']]) {
        assert.equal((await visit(stopOffers.stop, channel, code)).statusCode, 404)
    }
    assert.equal((await visit(stopOffers.askToStop, 'toString', 'code1')).statusCode, 404)
    assert.equal(db.tables.notification_preferences[0].email_offers, true)
})
