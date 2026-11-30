const supabase = require('../supabaseClient.js')
const { sendEventToStaff } = require('../controllers/events/staff_event_controller')
const { newPointsTransaction, validatePoints } = require('./points_service')
const { sendNotification } = require('./notification_service')
const { getAppDataField } = require('./app_data_service')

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
                                          .select('*')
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
                                          .select('id, customer_id')
                                          .maybeSingle()

    if (error) throw new Error('Failed to update order status')
    if (!data) throw new Error(`No order found with id ${id}`)

    if (data.customer_id) sendNotification(data.customer_id, {
        type: 'ORDER_STATUS_UPDATE',
        title: 'Order Status Updated!',
        message: status
    })

    return data
}

async function deleteOrder(id) {
    const { data, error } = await supabase.from('orders')
                                          .delete()
                                          .eq('id', id)

    if (error) {
        console.log(error)
        throw new Error('Failed to delete order')
    }

    console.log(`Order ${id} deleted successfully`)
    return data
}

async function addOrder(orderData) {
    const {
        customer_name,
        customer_id,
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

    const { data, error } = await supabase.from('orders')
                                          .insert({
                                              customer_name,
                                              customer_id,
                                              items,
                                              total_price,
                                              is_delivery,
                                              status: 'PENDING',
                                              payment_method,
                                              target_time,
                                              is_asap,
                                              delivery_address,
                                              notes,
                                              other
                                          })
                                          .select()
                                          .single()

    console.log(data)

    if (error) {
        console.log(error)
        throw new Error('Failed to create order')
    }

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

    console.log('Order created successfully')
    sendEventToStaff({ type: 'NEW_ORDER' })

    return data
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
    getAllOrders, getOrderById, getOrdersFromDate, updateOrderStatus, deleteOrder, addOrder, getTodayOrders, getOrderCustomerDetails
}
