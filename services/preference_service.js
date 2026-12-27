const supabase = require('../supabaseClient')

const PAGE_SIZE = 1000 // Supabase's limit per query

// What customers get until they choose for themselves. Offers are marketing, so by law customers have
// to ask for those, and every text costs money. The same defaults are in sql/002.
const DEFAULTS = { email_orders: true, email_offers: false, sms_orders: false, sms_offers: false }
const NAMES = Object.keys(DEFAULTS)

const withDefaults = row => Object.fromEntries(NAMES.map(name => [name, row?.[name] ?? DEFAULTS[name]]))

async function getPreferences(customer_id) {
    const { data, error } = await supabase
        .from('notification_preferences')
        .select('*')
        .eq('customer_id', customer_id)
        .maybeSingle()

    if (error) {
        console.log(error)
        throw new Error('Failed to load notification preferences')
    }

    return withDefaults(data)
}

/** `changes` only needs the preferences that are different. */
async function savePreferences(customer_id, changes) {
    const names = NAMES.filter(name => typeof changes[name] === 'boolean')
    if (names.length === 0) throw new Error('No notification preferences to save')

    const { data, error } = await supabase
        .from('notification_preferences')
        .upsert({
            customer_id,
            ...Object.fromEntries(names.map(name => [name, changes[name]])),
            updated_at: new Date().toISOString()
        })
        .select()
        .single()

    if (error) {
        console.log(error)
        throw new Error('Failed to save notification preferences')
    }

    return withDefaults(data)
}

/** Every customer who has asked for a kind of message: [{ user_id, tel, code }]. */
async function getSubscribers(preference) {
    const rows = []
    for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await supabase
            .from('notification_preferences')
            .select('unsubscribe_code, customers (user_id, tel)')
            .eq(preference, true)
            .order('customer_id')
            .range(from, from + PAGE_SIZE - 1)

        if (error) {
            console.log(error)
            throw new Error('Failed to load who wants offers')
        }

        rows.push(...data)
        if (data.length < PAGE_SIZE) break
    }
    return rows.map(({ unsubscribe_code, customers }) => ({ ...customers, code: unsubscribe_code }))
}

/** For the link in an offer. `channel` is 'email' or 'sms'. False if the code isn't anyone's. */
async function stopOffers(channel, code) {
    const { data, error } = await supabase
        .from('notification_preferences')
        .update({ [`${channel}_offers`]: false, updated_at: new Date().toISOString() })
        .eq('unsubscribe_code', code)
        .select('customer_id')

    if (error) {
        console.log(error)
        throw new Error('Failed to stop offers')
    }

    return data.length > 0
}

module.exports = {
    getPreferences, savePreferences, getSubscribers, stopOffers
}
