// What happens when a customer deletes their account. Everything that says who they are is erased.
// Their orders stay, as the restaurant has to be able to show what it sold and when, but with nothing
// left in them about the customer. The same happens by itself to guests, who have no account to delete.
// The privacy policy promises exactly this, so change both together.
const supabase = require('../supabaseClient.js')
const { deleteStripeCustomer } = require('./stripe_service')

const DAY = 24 * 60 * 60 * 1000
const GUESTS_KEPT = 30 * DAY // in case something was wrong with their order

// What else is kept for each customer, besides their orders and addresses.
const THEIR_TABLES = ['push_tokens', 'notification_preferences', 'notifications', 'points_transactions']

/** Resolves to the rows, or fails if the database refused. */
async function run(query) {
    const { data, error } = await query
    if (error) throw new Error(error.message)
    return data
}

// An order that's under way still needs a name, a phone number and an address. If nobody marks it as
// done, it's only waited for until the next day.
const isUnderWay = ({ status, created_at }) => status !== 'COMPLETED' && Date.now() - new Date(created_at) < DAY

// How an order was paid for stays with it, but not which card it was.
function withoutCard(other) {
    if (!other?.['Payment']) return other
    const { id, last4, ...payment } = other['Payment']
    return { ...other, 'Payment': payment }
}

/**
 * Takes away their login and their name, so that they can't sign in and aren't sent anything any more.
 * Resolves to the ids of the customers whose details are left to erase.
 */
async function closeAccount(user_id) {
    // Their login can't be deleted while a customer still points to it.
    const customers = await run(supabase
        .from('customers')
        .update({ user_id: null, first_names: null, last_name: null })
        .eq('user_id', user_id)
        .select('id'))

    const { error } = await supabase.auth.admin.deleteUser(user_id)
    if (error) {
        console.error('Failed to delete a login', error)
        throw new Error('Failed to delete account')
    }

    return customers.map(({ id }) => id)
}

/**
 * Erases a customer whose account is closed, or a guest. If it stops halfway, it can be run again to
 * finish. `name` is what their orders say instead of theirs, as it can't be empty.
 */
async function eraseCustomer(id, name = 'Deleted customer') {
    const orders = await run(supabase.from('orders').select('id, status, created_at, delivery_address, other').eq('customer_id', id))
    const underWay = orders.filter(isUnderWay)
    const finished = orders.filter(order => !underWay.includes(order))

    // An address they had removed is only known from the orders that went there. It's made theirs again
    // before it's taken off those, or it could be left behind.
    const deliveredTo = [...new Set(orders.map(order => order.delivery_address).filter(Boolean))]
    await run(supabase.from('addresses').update({ customer_id: id }).in('id', deliveredTo).is('customer_id', null))

    await Promise.all(finished.map(order => run(supabase
        .from('orders')
        .update({
            customer_id: null,
            customer_name: name,
            delivery_address: null,
            notes: null,
            other: withoutCard(order.other)
        })
        .eq('id', order.id))))

    const [customer] = await run(supabase
        .from('customers')
        .update({ default_address: null, points_balance: null })
        .eq('id', id)
        .select('stripe_id'))

    const stillNeeded = underWay.map(order => order.delivery_address)
    const addresses = await run(supabase.from('addresses').select('id').eq('customer_id', id))
    await run(supabase.from('addresses').delete().in('id', addresses.map(address => address.id).filter(address => !stillNeeded.includes(address))))

    await Promise.all(THEIR_TABLES.map(table => run(supabase.from(table).delete().eq('customer_id', id))))

    if (customer?.stripe_id) {
        await deleteStripeCustomer(customer.stripe_id)
        await run(supabase.from('customers').update({ stripe_id: null }).eq('id', id))
    }

    // While an order is under way, their phone number is all that's left here.
    if (underWay.length === 0) await run(supabase.from('customers').delete().eq('id', id))
}

async function deleteAccount(user_id) {
    for (const id of await closeAccount(user_id)) {
        // They can't sign in to try again, so whatever fails here is left to finishDeletedAccounts.
        await eraseCustomer(id).catch(err => console.error(`Failed to erase customer ${id}`, err))
    }
}

/**
 * Erases what's left of closed accounts: those that had an order under way, and any where something
 * went wrong. They're the customers with neither a login nor a name.
 */
async function finishDeletedAccounts() {
    const customers = await run(supabase.from('customers').select('id').is('user_id', null).is('first_names', null))
    for (const { id } of customers) {
        await eraseCustomer(id).catch(err => console.error(`Failed to finish erasing customer ${id}`, err))
    }
}

const eraseGuest = id => eraseCustomer(id, 'Guest')

async function eraseOldGuests() {
    const since = new Date(Date.now() - GUESTS_KEPT).toISOString()
    const guests = await run(supabase.from('customers').select('id').eq('is_guest', true).lt('created_at', since))
    for (const { id } of guests) {
        await eraseGuest(id).catch(err => console.error(`Failed to erase guest ${id}`, err))
    }
}

module.exports = {
    deleteAccount, closeAccount, finishDeletedAccounts, eraseGuest, eraseOldGuests
}
