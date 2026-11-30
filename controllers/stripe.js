const stripeService = require('../services/stripe_service.js')

async function checkout(req, res) {
    try {
        // The Stripe customer comes from the caller's own record, never from the request body.
        const data = await stripeService.checkout({
            ...req.body,
            customer_id: req.customer.id,
            stripe_id: req.customer.stripe_id
        })
        return res.json({ success: true, ...data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function customerSignUp(req, res) {
    try {
        const data = await stripeService.customerSignUp({
            customer: req.customer,
            email: req.authUser.email,
            firstName: req.body.firstName,
            lastName: req.body.lastName
        })
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function getKeys(req, res) {
    const data = stripeService.getKeys()
    return res.json({ success: true, data })
}

module.exports = {
    checkout, getKeys, customerSignUp
}