// Grant or revoke staff access for an existing Supabase Auth user.
//
//   node scripts/set-staff-role.js <email>            grant staff
//   node scripts/set-staff-role.js <email> --revoke   revoke staff
//
// Staff status lives in the user's app_metadata ({ role: 'staff' }), which only the service-role
// key can change. The user must sign in again (or wait for their token to refresh, up to ~1h)
// before the change takes effect.

require('dotenv').config()
const supabase = require('../supabaseClient.js')

async function findUserByEmail(email) {
    for (let page = 1; ; page++) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 })
        if (error) throw error
        const user = data.users.find(u => u.email?.toLowerCase() === email.toLowerCase())
        if (user) return user
        if (data.users.length < 1000) return null
    }
}

async function main() {
    const [email, flag] = process.argv.slice(2)
    if (!email) {
        console.error('Usage: node scripts/set-staff-role.js <email> [--revoke]')
        process.exit(1)
    }

    const user = await findUserByEmail(email)
    if (!user) {
        console.error(`No user found with email ${email}. Create it first (Supabase dashboard → Authentication → Add user).`)
        process.exit(1)
    }

    const app_metadata = { ...user.app_metadata, role: flag === '--revoke' ? null : 'staff' }
    const { error } = await supabase.auth.admin.updateUserById(user.id, { app_metadata })
    if (error) throw error

    console.log(`${flag === '--revoke' ? 'Revoked' : 'Granted'} staff role for ${email}`)
}

main().catch(err => {
    console.error(err)
    process.exit(1)
})
