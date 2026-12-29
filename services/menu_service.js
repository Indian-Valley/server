const supabase = require('../supabaseClient.js')
const { getAppDataField } = require('./app_data_service')

const tidy = name => name.trim().replace(/\s+/g, ' ')

// Printed orders are split into these sections, in this order. Any category not listed is a main.
const SECTIONS = ['EXTRAS', 'STARTERS', 'SIDES', 'MAINS', 'RICE & BREADS', 'SET MEALS', 'DRINKS']
const CATEGORY_SECTIONS = {
    1: 'EXTRAS',
    2: 'STARTERS',
    13: 'SIDES', // curry sauces
    14: 'SIDES', // vegetable dishes
    16: 'RICE & BREADS',
    17: 'RICE & BREADS',
    18: 'SET MEALS',
    19: 'DRINKS'
}

/** Which section a dish belongs in. `suffix` is the option chosen, as vegetable dishes come as a side or a main. */
function sectionOf(dish, suffix) {
    if (suffix === '(MAIN)') return 'MAINS'
    if (tidy(dish.name) === 'CHIPS') return 'SIDES' // the rest of the English dishes are mains
    return CATEGORY_SECTIONS[dish.category] ?? 'MAINS'
}

/**
 * Everything customers can order: { id: "665.2" (dish and option), price in pence, names, section, short_name }.
 * `names` are what the app may call it in an order. A dish that's also in another category has that
 * category in its name, like "CHICKEN TIKKA (STARTERS)". `short_name` leaves out what the section says.
 */
function listForSale(dishes, categories) {
    const sameName = {}
    for (const { name } of dishes) sameName[tidy(name)] = (sameName[tidy(name)] ?? 0) + 1

    return dishes.flatMap(dish => (dish.options ?? [null]).map(option => {
        const suffix = option?.suffix?.trim()
        const fullName = tidy([option?.prefix, dish.name, suffix].filter(Boolean).join(' '))
        const category = categories.find(({ id }) => id === dish.category)
        return {
            id: option ? `${dish.id}.${option.id}` : String(dish.id),
            price: Math.round((Number(dish.price) + Number(option?.price_modifier ?? 0)) * 100),
            names: sameName[tidy(dish.name)] > 1 ? [`${tidy(dish.name)} (${category.name.toUpperCase()})`] : [fullName],
            section: sectionOf(dish, suffix),
            short_name: fullName.replace(/ \((SIDE|MAIN)\)$/, '')
        }
    }))
}

// Kept until the "Menu Version" in app_data goes up, which is also what makes phones download the
// menu again. So after changing a price, raise the version: until then everyone keeps the old one.
let menu = null

async function getMenu() {
    const version = await getAppDataField('Menu Version')
    if (menu?.version === version) return menu

    // Without an order, the database puts a dish that's been changed after all the others.
    const [items, categories] = await Promise.all(['menu_items', 'menu_categories'].map(table => supabase.from(table).select('*').order('id')))
    if (items.error || categories.error) {
        console.error(items.error ?? categories.error)
        throw new Error('Failed to get the menu')
    }

    menu = { version, items: items.data, categories: categories.data, forSale: listForSale(items.data, categories.data) }
    return menu
}

const getMenuItems = async () => (await getMenu()).items
const getMenuCategories = async () => (await getMenu()).categories

/** What's being ordered, from the id the app or the website gives it: see listForSale. */
async function findItem(itemId) {
    const item = (await getMenu()).forSale.find(({ id }) => id === String(itemId))
    if (!item) throw new Error('Something in your basket isn\'t on the menu any more')
    return item
}

/** The price of a dish in pence, from the id the app gives it. */
const priceOf = async itemId => (await findItem(itemId)).price

/**
 * Adds a `section` and `short_name` to the items of an order, for printing, and puts them in the
 * order of the sections. Items it doesn't recognise go last, as they were.
 */
async function sortIntoSections(items) {
    const { forSale } = await getMenu()

    return items
        .map(item => {
            const found = forSale.find(({ id }) => id === String(item.id)) ?? forSale.find(({ names }) => names.includes(tidy(item.name)))
            return found ? { ...item, section: found.section, short_name: found.short_name } : item
        })
        .map((item, i) => ({ item, i, place: item.section ? SECTIONS.indexOf(item.section) : SECTIONS.length }))
        .sort((a, b) => a.place - b.place || a.i - b.i)
        .map(({ item }) => item)
}

module.exports = {
    getMenuItems, getMenuCategories, findItem, priceOf, sortIntoSections
}
