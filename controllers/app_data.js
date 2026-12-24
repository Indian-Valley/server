const appDataService = require('../services/app_data_service.js')

async function getAppData(req, res) {
    console.log(req.body)
    try {
        const data = await appDataService.getAppData()
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function setAcceptingOrders(req, res) {
    const { accepting } = req.body
    if (typeof accepting !== 'boolean') {
        return res.status(400).json({ success: false, error: 'accepting must be true or false' })
    }

    try {
        await appDataService.setAcceptingOrders(accepting)
        return res.status(200).json({ success: true, data: { accepting } })
    } catch (err) {
        console.error(err)
        return res.status(500).json({ success: false, error: err.message })
    }
}

module.exports = {
    getAppData, setAcceptingOrders
}