const addressService = require('../services/address_service.js')
const { isStaff, forbidden } = require('../middleware/auth.js')
const { userOwnsCustomer } = require('../services/customer_service.js')

// Customer IDs always come from the authenticated customer (req.customer), never the request body.

async function getCustomerAddress(req, res) {
    try {
        const data = await addressService.getCustomerAddress(req.customer.id)
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.log('Error:', err.message)
        return res.status(400).json({ success: false, error: err.message })
    }
}

// Staff can read any address (to deliver orders); customers only their own.
async function getAddress(req, res) {
    try {
        const data = await addressService.getAddress(req.params.address_id)
        if (!isStaff(req.authUser) && !(await userOwnsCustomer(req.authUser.id, data.customer_id))) {
            return forbidden(res)
        }
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.log('Error:', err.message)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function addCustomerAddress(req, res) {
    try {
        const data = await addressService.addCustomerAddress({ ...req.body, customer_id: req.customer.id })
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.log('Error:', err.message)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function updateAddress(req, res) {
    try {
        const id = req.params.address_id
        if (!(await addressService.addressBelongsTo(id, req.customer.id))) return forbidden(res)

        const data = await addressService.updateAddress({ ...req.body, id, customer_id: req.customer.id })
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.log('Error:', err.message)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function removeCustomerAddress(req, res) {
    try {
        if (!(await addressService.addressBelongsTo(req.body.id, req.customer.id))) return forbidden(res)

        await addressService.removeCustomerAddress({ ...req.body, customer_id: req.customer.id })
        return res.status(200).json({ success: true })
    } catch (err) {
        console.log('Error:', err.message)
        return res.status(400).json({ success: false, error: err.message })
    }
}

module.exports = {
    getCustomerAddress, addCustomerAddress, updateAddress, removeCustomerAddress, getAddress
}
