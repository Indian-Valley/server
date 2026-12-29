const supabase = require('../supabaseClient.js')
const { sendEventToStaff } = require('../controllers/events/staff_event_controller')
const { newPointsTransaction, validatePoints } = require('./points_service')
const { sendNotification, sendReceipt } = require('./notification_service')
const { getAppDataField, assertAcceptingOrders } = require('./app_data_service')
const { sortIntoSections } = require('./menu_service')
const { findPayment, linkPayment } = require('./stripe_service')

const STATUS_PUSH_MESSAGES = {
    'DELIVERING': 'Your order is on its way!',
    'READY TO COLLECT': 'Your order is ready to collect!',
    'COMPLETED': 'Your order is complete. Enjoy!'
}

// Only for the changes a customer has to do something about.
const STATUS_TEXT_MESSAGES = {
    'DELIVERING': order => `Your order #${order.id} is on its way!${order.payment_method === 'CASH' ? ` Please have £${Number(order.total_price).toFixed(2)} ready.` : ''}`,
    'READY TO COLLECT': order => `Your order #${order.id} is ready to collect.`
}

// Orders for the staff app come with who placed them and where they're going, so that a list of
// orders doesn't need two more requests for each one.
const WITH_CONTACT = `*,
    customer:customers!orders_customer_id_fkey (first_names, last_name, tel),
    address:addresses!orders_delivery_address_fkey (id, line1, line2, town, postcode, delivery_notes)`

const PAGE_SIZE = 1000 // Supabase's limit per query
const MAX_BULK_CLOSE = 500

function parseTime(value, name) {
    const time = new Date(value)
    if (!value || Number.isNaN(time.getTime())) throw new Error(`Invalid or missing date: ${name}`)
    return time.toISOString()
}

async function fetchAllPages(buildQuery) {
    const rows = []
    for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await buildQuery().order('id', { ascending: false }).range(from, from + PAGE_SIZE - 1)
        if (error) {
            console.log(error)
            throw new Error('Failed to fetch orders')
        }
        rows.push(...data)
        if (data.length < PAGE_SIZE) return rows
    }
}

// Orders placed from `from` up to but not including `to`. The caller works out the times, so that
// "a day" means a day where the restaurant is rather than on the server.
async function getOrdersBetween(from, to) {
    const start = parseTime(from, 'from')
    const end = parseTime(to, 'to')
    return fetchAllPages(() => supabase.from('orders').select(WITH_CONTACT).gte('created_at', start).lt('created_at', end))
}

async function getOpenOrdersBefore(before) {
    const end = parseTime(before, 'before')
    return fetchAllPages(() => supabase.from('orders').select(WITH_CONTACT).lt('created_at', end).neq('status', 'COMPLETED'))
}

// Tidies up old orders nobody marked as done. Deliberately doesn't notify the customers.
async function bulkCloseOrders(ids) {
    if (!Array.isArray(ids) || ids.length === 0 || !ids.every(Number.isInteger)) {
        throw new Error('ids must be a list of order numbers')
    }
    if (ids.length > MAX_BULK_CLOSE) throw new Error(`Close at most ${MAX_BULK_CLOSE} orders at a time`)

    const { data, error } = await supabase.from('orders')
                                          .update({ status: 'COMPLETED' })
                                          .in('id', ids)
                                          .neq('status', 'COMPLETED')
                                          .select('id')

    if (error) {
        console.log(error)
        throw new Error('Failed to close orders')
    }
    return data.map(order => order.id)
}

async function getAllOrders() {
    const { data, error } = await supabase.from('orders')
                                          .select('*')
                                          .order('created_at', { ascending: false })

    if (error) {
        console.log(error)
        throw new Error('Failed to fetch orders')
    }

    return data
}

async function getTodayOrders() {
    const today = new Date()
    today.setHours(0)
    today.setMinutes(0)
    today.setSeconds(0)

    const { data, error } = await supabase.from('orders')
                                          .select(WITH_CONTACT)
                                          .gte('created_at', today.toDateString())
                                          .order('created_at', { ascending: false })

    if (error) {
        console.log(error)
        throw new Error('Failed to fetch orders')
    }

    return data
}

async function getOrderById(id) {
    const { data, error } = await supabase
    .from('orders')
    .select('*')
    .eq('id', id)

    if (error) {
        console.log(error)
        throw new Error('Failed to fetch orders')
    }

    if (data.length === 0) {
        throw new Error(`No order found with id ${id}`)
    }

    return data[0]
}

/** The order that a payment was for, with who it's for and where it's going, or null if it hasn't been placed. */
async function getOrderByPayment(payment_id) {
    const { data, error } = await supabase.from('orders').select(WITH_CONTACT).eq('other->Payment->>id', payment_id).maybeSingle()

    if (error) {
        console.log(error)
        throw new Error('Failed to look up the order')
    }

    return data
}

async function getOrdersFromDate(date) {
    const { data, error } = await supabase.from('orders')
                                          .select('*')
                                          .gte('created_at', date)

    if (error) throw new Error('Failed to fetch orders')

    if (data.length === 0) {
        throw new Error(`No orders found from date: ${date}`)
    }

    return data
}

async function updateOrderStatus(id, { status }) {
    if (status === undefined || status === '' || status === null) {
        throw new Error('Missing required field: status')
    }

    // Notify the order's own customer (from the database), not a customerId sent by the client.
    const { data, error } = await supabase.from('orders')
                                          .update({ status })
                                          .eq('id', id)
                                          .neq('status', status)
                                          .select('id, customer_id, payment_method, total_price')
                                          .maybeSingle()

    if (error) throw new Error('Failed to update order status')
    // Nothing changed: it's either a wrong id, or a second press of a button that customers have
    // already been told about.
    if (!data) return getOrderById(id)

    // In the background: the status is saved, so a notification problem mustn't fail the request.
    if (data.customer_id) sendNotification(data.customer_id, {
        type: 'ORDER_STATUS_UPDATE',
        title: 'Order Status Updated!',
        message: status,
        pushMessage: STATUS_PUSH_MESSAGES[status],
        textMessage: STATUS_TEXT_MESSAGES[status]?.(data)
    }).catch(err => console.error(`Failed to notify customer about order ${id}`, err))

    return data
}

async function deleteOrder(id) {
    const { data, error } = await supabase.from('orders')
                                          .delete()
                                          .eq('id', id)
                                          .select('delivery_address')

    if (error) {
        console.log(error)
        throw new Error('Failed to delete order')
    }

    // If the customer has removed that address since, it was only being kept for this order. The
    // database refuses if another order went there too.
    const address = data[0]?.delivery_address
    if (address) await supabase.from('addresses').delete().eq('id', address).is('customer_id', null)

    console.log(`Order ${id} deleted successfully`)
}

/** Saves an order that's ready to be made, with its items sorted for printing. */
async function saveOrder(order) {
    // Only for how it's printed, so it mustn't stop an order.
    const items = await sortIntoSections(order.items).catch(err => {
        console.error('Failed to sort an order into sections', err)
        return order.items
    })

    const { data, error } = await supabase.from('orders')
                                          .insert({ ...order, items, status: 'PENDING' })
                                          .select()
                                          .single()

    if (error) {
        console.log(error)
        throw Object.assign(new Error('Failed to create order'), { code: error.code })
    }

    console.log(`Order ${data.id} created successfully`)
    return data
}

// `customer_id` and `stripe_id` have to come from the caller's own record.
async function addOrder(orderData) {
    const {
        customer_name,
        customer_id,
        stripe_id,
        items,
        total_price,
        is_delivery,
        is_asap,
        target_time,
        payment_method,
        delivery_address,
        points_redeemed,
        points_earned,
        notes,
        service_fee,
        delivery_fee=0,
        discounts=0,
        subtotal
    } = orderData

    if (!customer_name) throw new Error('Missing required fields: customer_name')
    if (!customer_id) throw new Error('Missing required fields: customer_id')
    if (!items) throw new Error('Missing required fields: items')
    if (!total_price) throw new Error('Missing required fields: total_price')
    if (!payment_method) throw new Error('Missing required fields: payment_method')

    if (is_delivery == null) {
        throw new Error('Missing required fields: is_delivery')
    } else if (is_delivery && !delivery_address) {
        throw new Error('Missing required fields: delivery_address')
    }

    // Card orders are stopped at /stripe/checkout instead: by this point the customer has already
    // paid, so an order placed just as staff pause must still go through.
    if (payment_method !== 'CARD') await assertAcceptingOrders()

    // Refused if Stripe says they haven't paid. If Stripe can't be reached the order still goes
    // through, as they probably have.
    let payment = null
    if (payment_method === 'CARD') {
        payment = await findPayment(stripe_id).catch(err => {
            console.error('Failed to look up a payment', err)
            return null
        })
        if (payment === undefined) throw new Error('We could not find your payment')
    }

    if (points_redeemed && points_redeemed > 0) {
        await validatePoints({ customer_id, points_redeemed })
    }

    if (is_delivery) {
        const { data: address } = await supabase
            .from('addresses')
            .select('id')
            .eq('id', delivery_address)
            .eq('customer_id', customer_id)
            .maybeSingle()
        if (!address) throw new Error('Invalid delivery address')
    }

    const other = {
        'Subtotal': subtotal,
        'Points Earned': points_earned
    }

    other['Service Fee'] = (service_fee)? service_fee : await getAppDataField('Service Fee')

    if (is_delivery && delivery_fee) other['Delivery Fee'] = delivery_fee
    if (discounts) other['Discounts'] = discounts
    if (points_redeemed) other['Points Redeemed'] = points_redeemed
    if (payment) other['Payment'] = payment.details

    const data = await saveOrder({
        customer_name,
        customer_id,
        items,
        total_price,
        is_delivery,
        payment_method,
        target_time,
        is_asap,
        delivery_address,
        notes,
        other
    })

    if (points_redeemed && points_redeemed > 0) {
        await newPointsTransaction({
            customer_id,
            amount: -points_redeemed,
            description: `Points spent on Order #${data.id}`
        })
    }
    if (points_earned && points_earned > 0) {
        await newPointsTransaction({
            customer_id,
            amount: points_earned,
            description: `Points earned on Order #${data.id}`
        })
    }

    if (payment) linkPayment(payment.id, data.id).catch(err => console.error(`Failed to link a payment to order ${data.id}`, err))
    announceOrder(data.id)
    sendReceipt(data).catch(err => console.error(`Failed to send the receipt for order ${data.id}`, err))

    return data
}

// The order is sent along, so that the till can show it straight away. If it can't be looked up,
// the till is still told, and loads it itself.
async function announceOrder(id) {
    let order = null
    try {
        const { data, error } = await supabase.from('orders').select(WITH_CONTACT).eq('id', id).maybeSingle()
        if (error) throw error
        order = data
    } catch (err) {
        console.error(`Failed to look up order ${id} for the staff app`, err)
    }
    sendEventToStaff({ type: 'NEW_ORDER', ...(order && { order }) })
}

// Contact details staff need to fulfil an order. Deliberately excludes Stripe IDs, points etc.
async function getOrderCustomerDetails(order_id) {
    const order = await getOrderById(order_id)
    if (!order.customer_id) return null

    const { data, error } = await supabase
        .from('customers')
        .select('first_names, last_name, tel')
        .eq('id', order.customer_id)
        .maybeSingle()

    if (error) {
        console.log(error)
        throw new Error('Failed to get order customer details')
    }

    return data
}

module.exports = {
    getAllOrders, getOrderById, getOrdersFromDate, updateOrderStatus, deleteOrder, addOrder, getTodayOrders, getOrderCustomerDetails,
    getOrdersBetween, getOpenOrdersBefore, bulkCloseOrders, saveOrder, announceOrder, getOrderByPayment
}
