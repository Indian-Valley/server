const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY)
const { priceOf } = require('./menu_service')
const supabase = require('../supabaseClient')
const { getAppDataField, assertAcceptingOrders } = require('./app_data_service')
const { validatePoints } = require('./points_service')

const connectedAccountID = process.env.STRIPE_CONNECTED_ACCOUNT_ID

// Card statements say whose Stripe account it is, and then this: "NEXA* INDIAN VALLEY". Stripe cuts it off
// after 22 characters, so the shortened descriptor in Stripe's settings can have 7 at most.
const ON_STATEMENTS = 'INDIAN VALLEY'

async function checkout({ customer_id, stripe_id, items, delivery, points_redeemed = 0 }) {
    if (!stripe_id) throw new Error('No payment account found for this customer')
    await assertAcceptingOrders()

    // Points come off the charge, so check the caller really has them (and the amount is valid).
    points_redeemed = Number(points_redeemed) || 0
    if (points_redeemed < 0) throw new Error('Invalid number of points to redeem')
    if (points_redeemed > 0) await validatePoints({ customer_id, points_redeemed })

    const calculateAmount = async (items) => {
        let total = 0
        for (const item of items) {
            total += await priceOf(item.id)
        }
        return total
    }

    const subtotal = await calculateAmount(items)
    const service_fee = await getAppDataField('Service Fee')*100
    const delivery_min_spend = await getAppDataField('Minimum Delivery')*100
    const delivery_fee = (delivery && subtotal < delivery_min_spend) ? await getAppDataField('Delivery Fee')*100 : 0

    const amount = Math.round(subtotal + delivery_fee + service_fee - points_redeemed)
    const app_fee = Math.round(amount * 0.1)

    const ephemeralKey = await stripe.ephemeralKeys.create(
        { customer: stripe_id },
        { apiVersion: '2025-06-30.basil' }
    )

    const paymentIntent = await stripe.paymentIntents.create({
        amount: amount,
        currency: 'gbp',
        customer: stripe_id,
        transfer_data: {
            destination: connectedAccountID,
        },
        application_fee_amount: app_fee,
        statement_descriptor_suffix: ON_STATEMENTS,
        setup_future_usage: 'on_session',
    })

    return {
        paymentIntent: paymentIntent.client_secret,
        ephemeralKey: ephemeralKey.secret,
        publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
    }
}

// `customer` is the caller's own customers row (from the auth middleware).
async function customerSignUp({ customer, email, firstName, lastName }) {
    // Idempotent: a retried sign-up must not create a second Stripe customer.
    if (customer.stripe_id) return customer

    const name = [firstName ?? customer.first_names, lastName ?? customer.last_name].filter(Boolean).join(' ')
    const stripeCustomer = await stripe.customers.create({
        email,
        name,
        metadata: { customer_id: String(customer.id) }
    })

    const { data, error } = await supabase
        .from('customers')
        .update({
            stripe_id: stripeCustomer.id
        })
        .eq('id', customer.id)
        .select('*')
        .single()

    if (error) throw new Error('Failed to create customer details')

    return data
}

const DAY = 24 * 60 * 60

// "apple_pay" -> "Apple Pay", "visa" -> "Visa"
const inWords = name => name.split('_').map(word => word[0].toUpperCase() + word.slice(1)).join(' ')

const isPaid = payment => ['succeeded', 'processing'].includes(payment.status)

/** How it was paid: { method: 'Visa', last4: '4242', wallet: 'Apple Pay', amount: 21.5 } */
function describePayment(payment) {
    const paidWith = payment.latest_charge?.payment_method_details
    const card = paidWith?.card ?? paidWith?.[paidWith.type]?.funding?.card // Revolut Pay has the card inside it
    const wallet = paidWith?.type === 'card' ? card.wallet?.type : paidWith?.type

    return {
        ...(card?.brand && { method: inWords(card.brand), last4: card.last4 }),
        ...(wallet && { wallet: inWords(wallet) }),
        amount: payment.amount / 100
    }
}

/**
 * The payment behind an order a customer has just placed: the latest one of theirs that isn't for
 * another order yet (see linkPayment). Resolves to undefined if there isn't one, which means they
 * haven't paid. { id, details } where `details` is from describePayment.
 */
async function findPayment(stripe_id) {
    if (!stripe_id) return undefined // Stripe would search everyone's payments

    const { data } = await stripe.paymentIntents.list({
        customer: stripe_id,
        created: { gte: Math.floor(Date.now() / 1000) - DAY },
        limit: 20,
        expand: ['data.latest_charge']
    })
    const payment = data.find(payment => isPaid(payment) && !payment.metadata.order_id)
    return payment && { id: payment.id, details: describePayment(payment) }
}

/** Marks a payment as used, and says in Stripe's dashboard which order it's for. */
function linkPayment(payment_id, order_id) {
    return stripe.paymentIntents.update(payment_id, { description: `Order #${order_id}`, metadata: { order_id: String(order_id) } })
}

/** Starts a guest's payment, of an `amount` in pence. They aren't a customer in Stripe, so no card is saved. */
function startGuestPayment(amount) {
    return stripe.paymentIntents.create({
        amount,
        currency: 'gbp',
        transfer_data: {
            destination: connectedAccountID,
        },
        application_fee_amount: Math.round(amount * 0.1),
        statement_descriptor_suffix: ON_STATEMENTS
    })
}

const getPayment = id => stripe.paymentIntents.retrieve(id, { expand: ['latest_charge'] })

/** Makes sure a payment can't go through any more. Fails if it just has. */
async function cancelPayment(payment) {
    if (payment.status !== 'canceled') await stripe.paymentIntents.cancel(payment.id)
}

/** Erases a customer from Stripe, along with their saved cards. It keeps its own record of past payments. */
async function deleteStripeCustomer(stripe_id) {
    await stripe.customers.del(stripe_id).catch(err => {
        if (err.code !== 'resource_missing') throw err // otherwise they're already gone
    })
}

function getKeys() {
    return {
        publishableKey: process.env.STRIPE_PUBLISHABLE_KEY
    }
}

module.exports = {
    checkout, customerSignUp, findPayment, linkPayment, deleteStripeCustomer, getKeys,
    startGuestPayment, getPayment, cancelPayment, isPaid, describePayment
}
