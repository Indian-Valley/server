const { sendEventToCustomer } = require('../controllers/events/customer_event_controller')
const { sendPush } = require('./push_service')
const { canEmail, sendEmails } = require('./email_service')
const { canText, toMobile, sendText, sendTexts } = require('./sms_service')
const { getPreferences, getSubscribers } = require('./preference_service')
const { getCustomerById } = require('./customer_service')
const { getAddress } = require('./address_service')
const { receiptEmail } = require('../emails/receipt')
const { postEmail } = require('../emails/post')
const supabase = require('../supabaseClient')

const PAGE_SIZE = 1000 // Supabase's limit per query
const INSERT_SIZE = 500

// Resend's free plan stops after 100 emails a day, and login codes and receipts are part of that. So
// a post that would use most of them isn't emailed. Raise this after moving to a paid plan.
const MOST_POST_EMAILS = Number(process.env.MOST_POST_EMAILS || 50)

// What staff can post, and the customer preference each kind respects for push notifications.
const POST_CATEGORIES = {
    promo: { type: 'PROMO', preference: 'offers' },
    announcement: { type: 'ANNOUNCEMENT', preference: 'other' },
    update: { type: 'MENU_UPDATE', preference: 'other' },
    event: { type: 'EVENT', preference: 'offers' }
}

/**
 * Notify one customer about their order. `pushMessage` is the wording for their phone's lock
 * screen; `message` is what the app itself uses. `textMessage` is optional, as texts cost money.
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

    if (notification.textMessage && canText() && (await getPreferences(customerId)).sms_orders) {
        const to = toMobile((await getCustomerById(customerId)).tel)
        if (to) await sendText({ to, text: notification.textMessage })
    }
}

/** Email a customer the receipt for the order they've just placed, unless they've turned those off. */
async function sendReceipt(order) {
    if (!canEmail() || !(await getPreferences(order.customer_id)).email_orders) return

    const { first_names, user_id } = await getCustomerById(order.customer_id)
    const address = order.is_delivery ? await getAddress(order.delivery_address) : null
    const { data, error } = await supabase.auth.admin.getUserById(user_id)
    if (error) throw error

    await sendEmails([{ to: data.user.email, ...receiptEmail(order, first_names, address) }])
}

/**
 * The same for a guest, if they gave an email address. That could be anybody's, so nothing they typed
 * goes in it apart from their postcode. Otherwise strangers could be written to in our name.
 */
async function sendGuestReceipt({ notes, ...order }, email, address) {
    if (!email || !canEmail()) return
    await sendEmails([{
        to: email,
        ...receiptEmail(order, null, address && { postcode: address.postcode }, 'You\'re getting this because this email address was given with an order at indianvalley.app.')
    }])
}

// Customers who can still sign in. A deleted account has no user_id, while it waits for its last order.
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

// Emails are kept with the login details, not in the customers table. Resolves to user id -> email.
async function getEmails() {
    const emails = new Map()
    for (let page = 1; ; page++) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: PAGE_SIZE })
        if (error) throw error
        data.users.forEach(user => emails.set(user.id, user.email))
        if (data.users.length < PAGE_SIZE) return emails
    }
}

// Where the server can be reached. LINKS_URL is for a shorter address of our own.
const stopLink = (channel, code) => {
    const { LINKS_URL, RENDER_EXTERNAL_URL, SERVER_URL } = process.env
    return `${LINKS_URL || RENDER_EXTERNAL_URL || SERVER_URL}/stop/${channel}/${code}`
}

async function getTextReaders() {
    const subscribers = await getSubscribers('sms_offers')
    return subscribers.map(({ tel, code }) => ({ to: toMobile(tel), code })).filter(({ to }) => to)
}

/**
 * How many customers a post would reach by email and by text, or null for one that isn't set up. A
 * post can't be emailed to more than `mostEmails`.
 */
async function getAudience() {
    const [email, sms] = await Promise.all([
        canEmail() ? getSubscribers('email_offers') : null,
        canText() ? getTextReaders() : null
    ])
    return { email: email?.length ?? null, sms: sms?.length ?? null, mostEmails: MOST_POST_EMAILS }
}

/**
 * Send a staff post to every customer: saved in their app, and pushed to phones that allow it. With
 * `email` or `sms`, also to the customers who have asked for offers that way.
 */
async function broadcast({ category, title, message, email, sms }) {
    const post = Object.hasOwn(POST_CATEGORIES, category ?? '') ? POST_CATEGORIES[category] : null
    title = typeof title === 'string' ? title.trim() : ''
    message = typeof message === 'string' ? message.trim() : ''

    if (!post) throw new Error('Unknown category')
    if (!title || title.length > 80) throw new Error('The title must be 1 to 80 characters')
    if (!message || message.length > 500) throw new Error('The message must be 1 to 500 characters')

    const customerIds = await getActiveCustomerIds()
    const emailReaders = email === true && canEmail() ? await getSubscribers('email_offers') : []
    const textReaders = sms === true && canText() ? await getTextReaders() : []

    if (emailReaders.length > MOST_POST_EMAILS) {
        throw new Error(`${emailReaders.length} customers want offers by email, which is more than the email plan allows at once. Post this without email, or upgrade the plan`)
    }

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

    const emails = emailReaders.length > 0 ? await getEmails() : null
    const emailed = await sendEmails(emailReaders.map(({ user_id, code }) => ({
        to: emails.get(user_id), ...postEmail({ title, message }, stopLink('email', code))
    })))
    const texted = await sendTexts(textReaders.map(({ to, code }) => ({
        to, text: `${title}\n${message}\nStop texts: ${stopLink('sms', code)}`
    })))

    return { customers: customerIds.length, pushed, emailed, texted }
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
    sendNotification, sendReceipt, sendGuestReceipt, broadcast, getAudience, getNotifications
}
