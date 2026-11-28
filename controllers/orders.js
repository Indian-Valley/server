const orderService = require('../services/order_service.js')

async function getAllOrders(req, res) {
    try {
        const data = await orderService.getAllOrders()
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(500).json({ success: false, error: err.message })
    }
}

async function getTodayOrders(req, res) {
    try {
        const data = await orderService.getTodayOrders()
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(500).json({ success: false, error: err.message })
    }
}

async function getOrderById(req, res) {
    try {
        const data = await orderService.getOrderById(req.params.id)
        return res.status(200).json(data)
    } catch (err) {
        console.error(err)
        return res.status(500).json({ error: err.message })
    }
}

async function getOrdersFromDate(req, res) {
    try {
        const data = await orderService.getOrdersFromDate(req.params.date)
        return res.status(200).json(data)
    } catch (err) {
        console.error(err)
        return res.status(500).json({ error: err.message })
    }
}

async function updateOrderStatus(req, res) {
    try {
        await orderService.updateOrderStatus(req.params.id, req.body)
        return res.status(200).json({ success: true })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function deleteOrder(req, res) {
    try {
        await orderService.deleteOrder(req.params.id)
        return res.status(200).json({ message: 'Order deleted successfully' })
    } catch (err) {
        console.error(err)
        return res.status(500).json({ error: err.message })
    }
}

async function addOrder(req, res) {
    try {
        const data = await orderService.addOrder(req.body)
        return res.status(200).json({ success: true, message: 'Order created successfully', order: data })
    } catch (err) {
        console.error(err)
        const status = err.message.startsWith('Missing required') ? 400 : 500
        return res.status(status).json({ success: false, error: err.message })
    }
}

async function getOrderCustomerDetails(req, res) {
    try {
        const data = await orderService.getOrderCustomerDetails(req.params.id)
        return res.status(200).json(data)
    } catch (err) {
        console.error(err)
        return res.status(500).json({ error: err.message })
    }}

module.exports = {
    getAllOrders, addOrder, getOrderById, getOrdersFromDate, updateOrderStatus, deleteOrder, getTodayOrders, getOrderCustomerDetails
}