const { sendEventToCustomer } = require('../controllers/events/customer_event_controller')
const { sendPush } = require('./push_service')
const supabase = require('../supabaseClient')

const PAGE_SIZE = 1000 // Supabase's limit per query
const INSERT_SIZE = 500

// What staff can post, and the customer preference each kind respects for push notifications.
const POST_CATEGORIES = {
    promo: { type: 'PROMO', preference: 'offers' },
    announcement: { type: 'ANNOUNCEMENT', preference: 'other' },
    update: { type: 'MENU_UPDATE', preference: 'other' },
    event: { type: 'EVENT', preference: 'offers' }
}

/**
 * Notify one customer about their order. `pushMessage` is the wording for their phone's lock
 * screen; `message` is what the app itself uses.
 */
async function sendNotification(customerId, notification) {

    sendEventToCustomer(customerId, notification)

    // Always push as well: a phone in someone's pocket can still look connected. The app doesn't
    // show the push when it is open, so nobody sees it twice.
    await sendPush({
        customer_id: customerId,
        preference: 'order_updates',
        title: notification.title,
        body: notification.pushMessage ?? notification.message,
        data: { type: notification.type }
    })

    const { error } = await supabase
    .from('notifications')
    .insert({
        customer_id: customerId,
        is_read: false,
        message: notification.message,
        title: notification.title,
        type: notification.type
    })

    if (error) {
        console.log(error)
        throw new Error('Failed to save notification')
    }
}

// Customers who can still sign in; deleted accounts keep their row but lose their user_id.
async function getActiveCustomerIds() {
    const ids = []
    for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await supabase
            .from('customers')
            .select('id')
            .not('user_id', 'is', null)
            .order('id')
            .range(from, from + PAGE_SIZE - 1)

        if (error) {
            console.log(error)
            throw new Error('Failed to load customers')
        }

        ids.push(...data.map(customer => customer.id))
        if (data.length < PAGE_SIZE) return ids
    }
}

/** Send a staff post to every customer: saved in their app, and pushed to phones that allow it. */
async function broadcast({ category, title, message }) {
    const post = Object.hasOwn(POST_CATEGORIES, category ?? '') ? POST_CATEGORIES[category] : null
    title = typeof title === 'string' ? title.trim() : ''
    message = typeof message === 'string' ? message.trim() : ''

    if (!post) throw new Error('Unknown category')
    if (!title || title.length > 80) throw new Error('The title must be 1 to 80 characters')
    if (!message || message.length > 500) throw new Error('The message must be 1 to 500 characters')

    const customerIds = await getActiveCustomerIds()

    for (let i = 0; i < customerIds.length; i += INSERT_SIZE) {
        const { error } = await supabase.from('notifications').insert(
            customerIds.slice(i, i + INSERT_SIZE).map(customer_id => ({
                customer_id, is_read: false, title, message, type: post.type
            }))
        )
        if (error) {
            console.log(error)
            throw new Error(i === 0 ? 'Failed to post' : `Only posted to the first ${i} customers`)
        }
    }

    customerIds.forEach(id => sendEventToCustomer(id, { type: post.type, title, message }))
    const pushed = await sendPush({
        customer_id: null, preference: post.preference, title, body: message, data: { type: post.type }
    })

    return { customers: customerIds.length, pushed }
}

async function getNotifications(customer_id) {

    if (!customer_id) {
        throw new Error('No customer id provided for getNotifications')
    }

    const { data, error } = await supabase.from('notifications')
                                          .select('*')
                                          .eq('customer_id', customer_id)
                                          .order('created_at', { ascending: false })

    if (error) {
        console.log(error)
        throw new Error('Failed to get customer notifications')
    }

    return data
}

module.exports = {
    sendNotification, broadcast, getNotifications
}
