const supabase = require('../supabaseClient.js')

let menuItems = []
let itemPrices = {}
let menuSetAt = null

function setMenuItem(items) {
    menuSetAt = Date.now()
    menuItems = items

    for (const item of items) {
        const inPence = Number(item.price) * 100
        if (item.options) {
            for (const option of item.options) {
                itemPrices[`${item.id}.${option.id}`] = inPence + Number(option.price_modifier ? option.price_modifier : 0) * 100
            }
        } else {
            itemPrices[item.id] = inPence
        }
    }
}

async function priceOf(itemId) {
    if (menuSetAt === null || Date.now() - menuSetAt > 1000 * 60 * 60) {
        console.log("Getting menu items")

        const { data, error } = await supabase
            .from('menu_items')
            .select('*')

        if (error) {
            console.error(error)
            return 0
        } else {
            setMenuItem(data)
        }
    }

    return itemPrices[itemId]
}

async function getMenuItems() {
    if (!menuSetAt || Date.now() - menuSetAt > 1000 * 60 * 60) {
        console.log("Getting menu items")

        const { data, error } = await supabase
            .from('menu_items')
            .select('*')

        if (error) throw new Error('Failed to get menu items')

        setMenuItem(data)
        return data
    } else {
        console.log("Using cached menu items")
        return menuItems
    }
}

async function getMenuCategories() {
    const { data, error } = await supabase
        .from('menu_categories')
        .select('*')

    if (error) throw new Error('Failed to get menu categories')

    return data
}

module.exports = {
    getMenuItems, getMenuCategories, priceOf
}
