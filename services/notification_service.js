const { sendEventToCustomer } = require('../controllers/events/customer_event_controller')
const supabase = require('../supabaseClient')
const e = require('express')

async function sendNotification(customerId, notification) {

    let sentSSE = sendEventToCustomer(customerId, notification)
    if (!sentSSE) {
        // TODO: Push notification here if customer wasn't online for sse
    }

    const { data, error } = await supabase
    .from('notifications')
    .insert({
        customer_id: customerId,
        is_read: false,
        message: notification.message,
        title: notification.title,
        type: notification.type
    })
    .select()
    .single()

    console.log(data)

    if (error) {
        console.log(error)
        throw new Error('Failed to create order')
    }

}

async function getNotifications(customer_id) {

    if (!customer_id) {
        throw new Error('No customer id provided for getNotifications')
    }

    const { data, error } = await supabase.from('notifications')
                                          .select('*')
                                          .eq('customer_id', customer_id)

    if (error) {
        console.log(error)
        throw new Error('Failed to get customer notifications')
    }

    return data
}

module.exports = {
    sendNotification, getNotifications
}