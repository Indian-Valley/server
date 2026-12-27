const supabase = require('../supabaseClient.js')

/** The login with this email address, or null if there isn't one. */
async function findUserByEmail(email) {
    for (let page = 1; ; page++) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 })
        if (error) throw error
        const user = data.users.find(u => u.email?.toLowerCase() === email.toLowerCase())
        if (user) return user
        if (data.users.length < 1000) return null
    }
}

module.exports = { findUserByEmail }
