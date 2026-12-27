const notificationService = require('../services/notification_service')
const pushService = require('../services/push_service')
const preferenceService = require('../services/preference_service')
const { canEmail } = require('../services/email_service')
const { canText } = require('../services/sms_service')

async function getNotifications(req, res) {
    try {
        const data = await notificationService.getNotifications(req.params.customer_id)
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function broadcast(req, res) {
    try {
        const data = await notificationService.broadcast(req.body)
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function getAudience(req, res) {
    try {
        const data = await notificationService.getAudience()
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

// Says which of the two are set up as well, so that the app doesn't offer ones that aren't.
const withChannels = preferences => ({ canEmail: canEmail(), canText: canText(), preferences })

async function getPreferences(req, res) {
    try {
        const data = await preferenceService.getPreferences(req.customer.id)
        return res.status(200).json({ success: true, data: withChannels(data) })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function savePreferences(req, res) {
    try {
        const data = await preferenceService.savePreferences(req.customer.id, req.body)
        return res.status(200).json({ success: true, data: withChannels(data) })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function registerPushToken(req, res) {
    try {
        await pushService.registerToken(req.customer.id, req.body)
        return res.status(200).json({ success: true })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function removePushToken(req, res) {
    try {
        await pushService.removeToken(req.customer.id, req.body.token)
        return res.status(200).json({ success: true })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

module.exports = {
    getNotifications, broadcast, getAudience, getPreferences, savePreferences, registerPushToken, removePushToken
}
