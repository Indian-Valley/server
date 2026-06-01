const stripeService = require('../services/stripe_service.js')

async function checkout(req, res) {
    try {
        const data = await stripeService.checkout(req.body)
        return res.json({ success: true, ...data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function customerSignUp(req, res) {
    try {
        const data = await stripeService.customerSignUp(req.body)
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