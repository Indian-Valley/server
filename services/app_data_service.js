const supabase = require('../supabaseClient.js')

let data = { }
let setAt = null

async function getAppData() {
    if (setAt === null || Date.now() - setAt > 1000 * 60 * 60) {

        const supabase_res = await supabase
        .from('app_data')
        .select('*')

        if (supabase_res.error) {
            console.log(supabase_res.error)
            throw new Error('Failed to get App Data')
        }

        data = supabase_res.data
        setAt = Date.now()
    }

    return data
}

async function getAppDataField(field) {
    await getAppData()

    const fieldData = data.filter((item) => item.data === field)[0]?.value

    if (!fieldData) {
        console.log(`Data for field '${field}' not found!`)
        throw new Error(`Data for field '${field}' not found!`)
    }

    return fieldData
}

const ACCEPTING_ORDERS = 'Accepting Orders'

// Staff can pause new orders from their app. Stored as 1 or 0; a missing row means open.
async function isAcceptingOrders() {
    const row = (await getAppData()).find((item) => item.data === ACCEPTING_ORDERS)
    return row ? Number(row.value) !== 0 : true
}

async function setAcceptingOrders(accepting) {
    const value = accepting ? 1 : 0

    const updated = await supabase
        .from('app_data')
        .update({ value })
        .eq('data', ACCEPTING_ORDERS)
        .select()
    let error = updated.error

    if (!error && updated.data.length === 0) {
        error = (await supabase.from('app_data').insert({ data: ACCEPTING_ORDERS, value })).error
    }

    if (error) {
        console.log(error)
        throw new Error('Failed to update whether orders are accepted')
    }

    setAt = null // reload on the next read, so the change applies straight away
}

async function assertAcceptingOrders() {
    if (!(await isAcceptingOrders())) {
        throw new Error('Sorry, we are not taking new orders at the moment. Please try again later.')
    }
}

module.exports = {
    getAppData, getAppDataField, isAcceptingOrders, setAcceptingOrders, assertAcceptingOrders
}
