const addressService = require('../services/address_service.js')

async function getCustomerAddress(req, res) {
    try {
        const data = await addressService.getCustomerAddress(req.params.customer_id)
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.log('Error:', err.message, req.body)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function getAddress(req, res) {
    try {
        const data = await addressService.getAddress(req.params.address_id)
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.log('Error:', err.message, req.body)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function addCustomerAddress(req, res) {
    try {
        const data = await addressService.addCustomerAddress(req.body)
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.log('Error:', err.message, req.body)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function updateAddress(req, res) {
    try {
        const data = await addressService.updateAddress(req.body)
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.log('Error:', err.message, req.body)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function removeCustomerAddress(req, res) {
    try {
        await addressService.removeCustomerAddress(req.body)
        return res.status(200).json({ success: true })
    } catch (err) {
        console.log('Error:', err.message, req.body)
        return res.status(400).json({ success: false, error: err.message })
    }
}

module.exports = {
    getCustomerAddress, addCustomerAddress, updateAddress, removeCustomerAddress, getAddress
}