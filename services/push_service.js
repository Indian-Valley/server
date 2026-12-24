const supabase = require('../supabaseClient')

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'
const BATCH_SIZE = 100 // Expo's limit per request
const PAGE_SIZE = 1000 // Supabase's limit per query

// Which of a device's preferences allows each kind of push.
const PREFERENCES = ['order_updates', 'offers', 'other']

async function registerToken(customer_id, { token, platform, order_updates, offers, other }) {
    if (typeof token !== 'string' || !/^Expo(nent)?PushToken\[.+\]$/.test(token)) {
        throw new Error('Invalid push token')
    }

    // One row per device: signing in as someone else on the same phone moves it to them.
    const { error } = await supabase.from('push_tokens').upsert({
        token,
        customer_id,
        platform,
        order_updates: order_updates === true,
        offers: offers === true,
        other: other === true,
        updated_at: new Date().toISOString()
    })

    if (error) {
        console.log(error)
        throw new Error('Failed to register for push notifications')
    }
}

async function removeToken(customer_id, token) {
    const { error } = await supabase.from('push_tokens').delete().eq('token', token).eq('customer_id', customer_id)

    if (error) {
        console.log(error)
        throw new Error('Failed to unregister from push notifications')
    }
}

// customer_id null means every customer.
async function getTokens(preference, customer_id) {
    if (!PREFERENCES.includes(preference)) throw new Error(`Unknown push preference ${preference}`)

    const tokens = []
    for (let from = 0; ; from += PAGE_SIZE) {
        let query = supabase.from('push_tokens').select('token').eq(preference, true)
        if (customer_id !== null) query = query.eq('customer_id', customer_id)

        const { data, error } = await query.order('token').range(from, from + PAGE_SIZE - 1)
        if (error) throw new Error(`Failed to load push tokens: ${error.message}`)

        tokens.push(...data.map(row => row.token))
        if (data.length < PAGE_SIZE) return tokens
    }
}

/**
 * Push to one customer's devices, or everyone's when customer_id is null. Never throws, because a
 * push is always an extra on top of the saved in-app notification. Returns how many were accepted.
 */
async function sendPush({ customer_id, preference, title, body, data }) {
    let accepted = 0
    try {
        const tokens = await getTokens(preference, customer_id)

        for (let i = 0; i < tokens.length; i += BATCH_SIZE) {
            const batch = tokens.slice(i, i + BATCH_SIZE)
            const res = await fetch(EXPO_PUSH_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify(batch.map(to => ({ to, title, body, data, sound: 'default' })))
            })
            const { data: tickets, errors } = await res.json()
            if (!Array.isArray(tickets)) {
                console.error('Expo rejected a push batch', errors)
                continue
            }

            const gone = batch.filter((_, n) => tickets[n]?.details?.error === 'DeviceNotRegistered')
            if (gone.length > 0) await supabase.from('push_tokens').delete().in('token', gone)

            tickets.filter(t => t.status !== 'ok').forEach(t => console.error('Push failed', t.message))
            accepted += tickets.filter(t => t.status === 'ok').length
        }
    } catch (err) {
        console.error('Failed to send push notifications', err)
    }
    return accepted
}

module.exports = {
    registerToken, removeToken, sendPush
}
