const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY)
const { priceOf } = require('./menu_service')
const supabase = require('../supabaseClient')
const { getAppData } = require('./app_data_service')

const connectedAccountID = process.env.STRIPE_CONNECTED_ACCOUNT_ID

async function checkout({ stripe_id, items, delivery, points_redeemed = 0 }) {
    const appdata = await getAppData()

    const find = (key) => {
        return appdata.filter((item) => item.data === key)[0].value
    }

    const calculateAmount = async (items) => {
        let total = 0
        for (const item of items) {
            total += await priceOf(item.id)
        }
        return total
    }

    const subtotal = await calculateAmount(items)
    const service_fee = find('Service Fee')*100
    const delivery_min_spend = find('Minimum Delivery')*100
    const delivery_fee = (delivery && subtotal < delivery_min_spend) ? find('Delivery Fee')*100 : 0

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

async function customerSignUp({ user_id, email, firstName, lastName }) {
    console.log('customer sign up', { user_id, email, firstName, lastName })

    const customer = await stripe.customers.create({
        email,
        name: `${firstName} ${lastName}`
    })

    const { data, error } = await supabase
        .from('customers')
        .update({
            stripe_id: customer.id
        })
        .eq('user_id', user_id)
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
