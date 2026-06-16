const notificationService = require('../services/notification_service')

async function getNotifications(req, res) {
    try {
        const data = await notificationService.getNotifications(req.params.customer_id)
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

module.exports = {
    getNotifications
}