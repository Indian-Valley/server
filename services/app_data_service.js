const supabase = require('../supabaseClient.js')

let data = { }
let setAt = null

async function getAppData() {
    if (!setAt || Date.now() - setAt > 1000 * 60 * 60) {

        const supabase_res = await supabase
        .from('app_data')
        .select('*')

        if (supabase_res.error) {
            console.log(supabase_res.error)
            throw new Error('Failed to get App Data')
        }

        data = supabase_res.data
    }

    return data
}

module.exports = {
    getAppData
}
