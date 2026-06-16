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

module.exports = {
    getAppData, getAppDataField
}
