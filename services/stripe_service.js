const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY)
const { priceOf } = require('./menu_service')
const supabase = require('../supabaseClient')
const { getAppDataField, assertAcceptingOrders } = require('./app_data_service')
const { validatePoints } = require('./points_service')

const connectedAccountID = process.env.STRIPE_CONNECTED_ACCOUNT_ID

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

function getKeys() {
    return {
        publishableKey: process.env.STRIPE_PUBLISHABLE_KEY
    }
}

module.exports = {
    checkout, customerSignUp, getKeys
}
