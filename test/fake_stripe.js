// A stand-in for Stripe that only knows about payments, and which customers there are. Load this
// before anything that uses stripe_service.js, then fill in `stripe.payments` for each test, newest
// first, and `stripe.customers` with their ids.
const stripe = { payments: [], customers: [], down: false }

const card = (brand, last4, wallet = null) => ({ type: 'card', card: { brand, last4, wallet: wallet && { type: wallet } } })

/** A payment as Stripe returns it. `paidWith` is what's on its charge. */
const payment = (id, { customer = 'cus_1', status = 'succeeded', amount = 2150, paidWith = card('visa', '4242'), metadata = {} } = {}) => ({
    id, customer, status, amount, metadata, created: Math.floor(Date.now() / 1000),
    latest_charge: status === 'succeeded' ? { payment_method_details: paidWith } : null
})

const paymentIntents = {
    list: async ({ customer, created, limit }) => {
        if (stripe.down) throw new Error('connection error')
        return { data: stripe.payments.filter(p => (!customer || p.customer === customer) && p.created >= created.gte).slice(0, limit) }
    },
    update: async (id, changes) => Object.assign(stripe.payments.find(p => p.id === id), changes)
}

const customers = {
    del: async id => {
        if (stripe.down) throw new Error('connection error')
        if (!stripe.customers.includes(id)) throw Object.assign(new Error('No such customer'), { code: 'resource_missing' })
        stripe.customers = stripe.customers.filter(other => other !== id)
        return { id, deleted: true }
    }
}

require.cache[require.resolve('stripe')] = { id: 'stripe', loaded: true, exports: () => ({ paymentIntents, customers }) }

module.exports = { stripe, payment, card }
