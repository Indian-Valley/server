const customerService = require('../services/customer_service.js')
const { deleteAccount } = require('../services/delete_account_service.js')

async function getCustomer(req, res) {
    try {
        const data = await customerService.getCustomer(req.params.customer_uuid)
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function updateCustomerDetails(req, res) {
    try {
        const data = await customerService.updateCustomerDetails(req.params.customer_id, req.body)
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function getCustomerCurrentOrders(req, res) {
    try {
        const data = await customerService.getCustomerCurrentOrders(req.params.customer_id)
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function getCustomerPreviousOrders(req, res) {
    try {
        const data = await customerService.getCustomerPreviousOrders(req.params.customer_id)
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function deleteCustomer(req, res) {
    try {
        // Always the signed-in user's own account; any user_id in the body is ignored.
        await deleteAccount(req.authUser.id)
        return res.status(200).json({ success: true, message: 'Customer deleted successfully' })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

module.exports = {
    getCustomer, updateCustomerDetails, getCustomerPreviousOrders, deleteCustomer, getCustomerCurrentOrders
}