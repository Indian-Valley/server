const menuService = require('../services/menu_service.js')

async function getMenuItems(req, res) {
    try {
        const data = await menuService.getMenuItems()
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

async function getMenuCategories(req, res) {
    try {
        const data = await menuService.getMenuCategories()
        return res.status(200).json({ success: true, data })
    } catch (err) {
        console.error(err)
        return res.status(400).json({ success: false, error: err.message })
    }
}

module.exports = {
    getMenuItems, getMenuCategories
}