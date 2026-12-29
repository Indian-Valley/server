const guestService = require('../services/guest_service.js')

/** Answers with what `act` resolves to, or with why it was refused. */
const answer = act => async (req, res) => {
    try {
        return res.status(200).json({ success: true, ...(await act(req)) })
    } catch (err) {
        console.error(err)
        // Stripe's own messages are meant for us, and can have account numbers in them.
        const error = err.type?.startsWith('Stripe') ? 'Something went wrong with the payment. Please try again.' : err.message
        return res.status(err.status ?? 400).json({ success: false, error })
    }
}

module.exports = {
    deliversTo: answer(async req => ({ delivers: guestService.deliversTo(req.params.postcode) })),
    addOrder: answer(async req => ({ order: await guestService.placeOrder(req.body) })),
    startPayment: answer(req => guestService.startPayment(req.body)),
    finishPayment: answer(async req => ({ order: await guestService.finishPayment(req.body) }))
}
