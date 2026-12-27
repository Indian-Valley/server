// Delete the account of a customer who has asked for it by email, as our website says they can. (In
// the app, they can do it themselves.)
//
//   node scripts/delete-account.js <email>
//
// Only do this if the request came from that email address, and reply once it's done. The account is
// closed straight away. The live server erases the rest within the hour, or if an order is still under
// way, once that's finished. Supabase's own dashboard refuses to delete a customer's login.

require('dotenv').config()
const { findUserByEmail } = require('./find-user.js')
const { closeAccount } = require('../services/delete_account_service.js')

async function main() {
    const [email] = process.argv.slice(2)
    if (!email) {
        console.error('Usage: node scripts/delete-account.js <email>')
        process.exit(1)
    }

    const user = await findUserByEmail(email)
    if (!user) {
        console.error(`No account found with email ${email}`)
        process.exit(1)
    }
    if (user.app_metadata?.role === 'staff') {
        console.error(`${email} is a staff account, so it hasn't been deleted`)
        process.exit(1)
    }

    await closeAccount(user.id)
    console.log(`Closed the account of ${email}. The server will erase the rest within the hour, or once their last order is finished.`)
}

main().catch(err => {
    console.error(err)
    process.exit(1)
})
