const pointsService = require('../services/points_service.js')

async function getCustomerPointsTransactions(req, res) {
    try {
        const data = await pointsService.getCustomerPointsTransactions(req.params.customer_id)
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}


async function validatePoints(req, res) {
    try {
        const data = await pointsService.validatePoints({
            customer_id: req.customer.id,
            points_redeemed: req.body.points_redeemed
        })
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function newPointsTransaction(req, res) {
    try {
        const data = await pointsService.newPointsTransaction(req.body)
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

module.exports = {
    getCustomerPointsTransactions, newPointsTransaction, validatePoints
}