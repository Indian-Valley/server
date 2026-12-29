// Ordering on the website without an account. Nothing a guest sends can be taken on trust, so all of it
// is checked here, and what they pay is worked out again from the menu.
const supabase = require('../supabaseClient')
const { getAppData, assertAcceptingOrders } = require('./app_data_service')
const { findItem } = require('./menu_service')
const { postCodeValid } = require('./address_service')
const { saveOrder, announceOrder, getOrderByPayment } = require('./order_service')
const { startGuestPayment, getPayment, cancelPayment, linkPayment, isPaid, describePayment } = require('./stripe_service')
const { sendGuestReceipt } = require('./notification_service')
const { eraseGuest } = require('./delete_account_service')

const ALREADY_THERE = '23505' // the database's code for refusing a second one of something
const HOUR = 60 * 60 * 1000

// Food takes 40 minutes, so anyone who paid later than this would be promised it for a time that's gone.
const TIME_TO_PAY = HOUR / 2

// 10% off orders that are collected and paid for in cash, from £12 without the set meals. The apps and
// the website work out the same offer.
const OFFER = { percent: 10, from: 1200 }

const refusal = (message, status = 400) => Object.assign(new Error(message), { status })

// ── Checking what they sent ──

/** What they typed, without anything a printer would trip over. */
function typed(value, name, { most = 100, optional = false } = {}) {
    const text = typeof value === 'string' ? value.replace(/(?!\n)\p{Cc}/gu, ' ').trim() : ''
    if (!text && !optional) throw refusal(`Please enter your ${name}`)
    if (text.length > most) throw refusal(`Please make your ${name} shorter`)
    return text
}

function checkPhone(value) {
    const tel = typed(value, 'phone number').replace(/[^0-9+]/g, '').replace(/^00/, '+').replace(/^\+440/, '+44')
    if (!/^(?:0|\+44)\d{9,10}$/.test(tel)) throw refusal('Please enter a UK phone number')
    return tel
}

function checkEmail(value) {
    const email = typed(value, 'email address', { most: 254, optional: true })
    if (email && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) throw refusal('Please check your email address')
    return email || null
}

/** "br52ra" -> "BR5 2RA", or null if it isn't a whole postcode. */
function tidyPostcode(value) {
    const [, area, rest] = /^([A-Z]{1,2}\d[A-Z\d]?)(\d[A-Z]{2})$/.exec(String(value).toUpperCase().replace(/\s/g, '')) ?? []
    return area ? `${area} ${rest}` : null
}

const deliversTo = postcode => {
    const tidy = tidyPostcode(postcode)
    return tidy !== null && postCodeValid(tidy)
}

function checkAddress(address) {
    const postcode = tidyPostcode(typed(address?.postcode, 'postcode'))
    if (!postcode) throw refusal('Please check your postcode')
    if (!deliversTo(postcode)) throw refusal('Sorry, it doesn\'t seem like we deliver here')
    return {
        line1: typed(address.line1, 'address'),
        line2: typed(address.line2, 'address', { optional: true }) || null,
        town: typed(address.town, 'town'),
        postcode,
        delivery_notes: typed(address.directions, 'directions', { most: 300, optional: true }) || null
    }
}

function checkItems(items) {
    if (!Array.isArray(items) || items.length === 0) throw refusal('Your basket is empty')
    const isReal = item => Number.isInteger(item?.quantity) && item.quantity > 0 && item.quantity < 100
    if (items.length > 100 || !items.every(isReal)) throw refusal('Please check your basket')
    return items
}

/** What an order costs, in pence. The website has already worked out the same, to show it. */
async function price(basket, isDelivery, paysCash) {
    const items = await Promise.all(basket.map(async ({ id, quantity }) => {
        const { names, price, section } = await findItem(id)
        return { id: String(id), name: names[0], quantity, price, section }
    }))
    const appData = await getAppData()
    const setting = name => Math.round(Number(appData.find(({ data }) => data === name)?.value ?? 0) * 100)
    const sum = items => items.reduce((total, { price, quantity }) => total + price * quantity, 0)

    const subtotal = sum(items)
    const service = setting('Service Fee')
    const delivery = isDelivery && subtotal < setting('Minimum Delivery') ? setting('Delivery Fee') : 0
    const inOffer = sum(items.filter(({ section }) => section !== 'SET MEALS'))
    const discount = !isDelivery && paysCash && inOffer >= OFFER.from ? Math.round(inOffer * OFFER.percent / 100) : 0

    return { items, subtotal, service, delivery, discount, total: subtotal + service + delivery - discount }
}

/** Checks everything about an order. Resolves to who it's for, and the order as it's going to be saved. */
async function prepare(body, payment_method) {
    const is_delivery = body.is_delivery === true
    const contact = {
        name: typed(body.name, 'name', { most: 60 }),
        tel: checkPhone(body.tel),
        email: checkEmail(body.email),
        address: is_delivery ? checkAddress(body.address) : null
    }
    const notes = typed(body.notes, 'notes', { most: 500, optional: true })
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(body.target_time)) throw refusal('Please choose a time')

    const { items, subtotal, service, delivery, discount, total } = await price(checkItems(body.items), is_delivery, payment_method === 'CASH')
    if (body.total !== total) {
        throw refusal('Our prices have changed since you opened the menu. Please check your basket and try again.', 409)
    }

    return {
        contact,
        order: {
            customer_name: contact.name,
            items: items.map(({ id, name, quantity, price }) => ({ id, name, quantity, price: price / 100 })),
            total_price: total / 100,
            is_delivery,
            is_asap: body.is_asap === true,
            target_time: body.target_time,
            payment_method,
            notes: [notes, contact.address?.delivery_notes].filter(Boolean).join('\n\n') || null,
            other: {
                'Subtotal': subtotal / 100,
                'Service Fee': service / 100,
                ...(delivery && { 'Delivery Fee': delivery / 100 }),
                ...(discount && { 'Discounts': discount / 100 })
            }
        }
    }
}

// ── Placing orders ──

async function insert(table, row) {
    const { data, error } = await supabase.from(table).insert(row).select().single()
    if (error) {
        console.log(error)
        throw new Error('Failed to create order')
    }
    return data
}

/** Saves a guest and their order, and sends it to the tills. `payment` is Stripe's, for a card order. */
async function addOrder({ contact, order }, payment = null) {
    const { name, tel, email, address } = contact
    const guest = await insert('customers', { first_names: name, tel, is_guest: true })

    let placed
    try {
        const saved = address && await insert('addresses', { ...address, customer_id: guest.id })
        placed = await saveOrder({
            ...order,
            customer_id: guest.id,
            delivery_address: saved?.id ?? null,
            other: payment ? { ...order.other, 'Payment': { id: payment.id, ...describePayment(payment) } } : order.other
        })
    } catch (err) {
        // Nothing was ordered, so there's no reason to keep their details.
        await eraseGuest(guest.id).catch(err => console.error(`Failed to erase guest ${guest.id}`, err))
        throw err
    }

    if (payment) linkPayment(payment.id, placed.id).catch(err => console.error(`Failed to link a payment to order ${placed.id}`, err))
    announceOrder(placed.id)
    sendGuestReceipt(placed, email, address).catch(err => console.error(`Failed to send the receipt for order ${placed.id}`, err))

    return { ...placed, address }
}

/** What the website shows a guest about their order. */
const summary = ({ id, created_at, items, total_price, other, is_delivery, is_asap, target_time, payment_method, address }) => ({
    id, created_at, total_price, other, is_delivery, is_asap, target_time, payment_method,
    items: items.map(({ name, quantity, price }) => ({ name, quantity, price })),
    address: address && { line1: address.line1, line2: address.line2, town: address.town, postcode: address.postcode }
})

// Orders placed in the last hour, by the name the website gave each attempt. If our answer gets lost on
// the way, the guest presses the button again, and mustn't get their dinner twice.
const attempts = new Map()

function once(attempt, place) {
    if (typeof attempt !== 'string' || !attempt || attempt.length > 100) return place()
    if (!attempts.has(attempt)) {
        const order = place()
        attempts.set(attempt, order)
        order.catch(() => attempts.delete(attempt)) // nothing was placed, so they can try again
        setTimeout(() => attempts.delete(attempt), HOUR).unref()
    }
    return attempts.get(attempt)
}

/** Places an order that's paid for in cash. */
function placeOrder(body) {
    return once(body.attempt, async () => {
        await assertAcceptingOrders()
        return summary(await addOrder(await prepare(body, 'CASH')))
    })
}

// ── Paying by card ──
// The order waits in unpaid_orders until Stripe has the money. Usually the website says so, straight
// after they've paid. If it can't, because they closed it or lost their signal, finishPayments notices.

/** A payment, or undefined if Stripe doesn't know it, like one from before a change of Stripe account. */
const lookUpPayment = id => getPayment(id).catch(err => {
    if (err.code !== 'resource_missing') throw err
})

/** A guest's payment, from what startPayment gave the website for it. */
async function findGuestPayment({ id, secret }) {
    const payment = /^pi_\w+$/.test(id) ? await lookUpPayment(id) : undefined
    if (!payment || payment.client_secret !== secret) throw refusal('We could not find your payment', 404)
    return payment
}

const forgetUnpaid = payment_id => supabase.from('unpaid_orders').delete().eq('payment_id', payment_id)

/** Places the order that a payment was for. It's only placed once, however often this is called. */
async function placePaidOrder(payment) {
    const { data: unpaid, error } = await supabase.from('unpaid_orders').select('details').eq('payment_id', payment.id).maybeSingle()
    if (error) {
        console.log(error)
        throw new Error('Failed to look up the order')
    }

    let order = await getOrderByPayment(payment.id)
    if (!order) {
        if (!unpaid) throw refusal('We could not find your order', 404)
        order = await addOrder(unpaid.details, payment).catch(err => {
            if (err.code === ALREADY_THERE) return getOrderByPayment(payment.id) // at the very same moment
            throw err
        })
    }

    await forgetUnpaid(payment.id)
    return order
}

/** Makes sure that an order nobody paid for can't be paid for any more. */
async function dropUnpaid(payment) {
    await cancelPayment(payment)
    await forgetUnpaid(payment.id)
}

/**
 * Checks an order and starts its payment. Resolves to { payment: { id, secret } }. `previous` is the
 * same from an earlier try, if there was one. When an earlier try has gone through after all, it
 * resolves to { order } instead, so that nobody orders or pays twice.
 */
async function startPayment({ previous, ...body }) {
    // They may have ordered with cash first, and changed to card because our answer got lost.
    const inCash = await attempts.get(body.attempt)?.catch(() => null)
    if (inCash) return { order: inCash }

    if (previous) {
        const earlier = await findGuestPayment(previous).catch(err => {
            if (err.status !== 404) throw err
        })
        if (earlier && isPaid(earlier)) return { order: summary(await placePaidOrder(earlier)) }
        if (earlier) await dropUnpaid(earlier)
    }

    await assertAcceptingOrders()
    const details = await prepare(body, 'CARD')
    const { id, client_secret } = await startGuestPayment(body.total)

    const { error } = await supabase.from('unpaid_orders').insert({ payment_id: id, details })
    if (error) {
        console.log(error)
        throw new Error('Failed to start your payment')
    }
    return { payment: { id, secret: client_secret } }
}

/** Places the order once it's paid for. Resolves to the same order if that has already happened. */
async function finishPayment(body) {
    const payment = await findGuestPayment(body)
    if (!isPaid(payment)) throw refusal('Your payment didn\'t go through, so nothing has been ordered', 402)
    return summary(await placePaidOrder(payment))
}

/** Places the orders that turn out to be paid for, and drops the ones nobody paid for in time. */
async function finishPayments() {
    const { data, error } = await supabase.from('unpaid_orders').select('payment_id, created_at')
    if (error) throw new Error(error.message)

    for (const { payment_id, created_at } of data) {
        try {
            const payment = await lookUpPayment(payment_id)
            if (!payment) await forgetUnpaid(payment_id)
            else if (isPaid(payment)) await placePaidOrder(payment)
            else if (Date.now() - new Date(created_at) > TIME_TO_PAY) await dropUnpaid(payment)
        } catch (err) {
            console.error(`Failed to finish payment ${payment_id}`, err)
        }
    }
}

module.exports = {
    deliversTo, placeOrder, startPayment, finishPayment, finishPayments
}
