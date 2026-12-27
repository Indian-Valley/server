const supabase = require('../supabaseClient.js')

// True if the customers row `customer_id` belongs to the auth user `user_id`.
async function userOwnsCustomer(user_id, customer_id) {
    if (!user_id || customer_id == null) return false

    const { data, error } = await supabase
        .from('customers')
        .select('id')
        .eq('id', customer_id)
        .eq('user_id', user_id)
        .maybeSingle()

    if (error) {
        console.error('Failed to check customer ownership', error)
        return false
    }
    return !!data
}

async function getCustomer(customer_uuid) {
    if (!customer_uuid) {
        throw new Error('No customer id provided')
    }

    console.log('getting customer', customer_uuid)

    const { data, error } = await supabase
        .from('customers')
        .select('*')
        .eq('user_id', customer_uuid)
        .single()

    if (error) throw new Error('Failed to get customer')

    return data
}

async function getCustomerById(customer_id) {
    if (!customer_id) {
        throw new Error('No customer id provided')
    }

    console.log('getting customer', customer_id)

    const { data, error } = await supabase
    .from('customers')
    .select('*')
    .eq('id', customer_id)
    .single()

    if (error) throw new Error('Failed to get customer')

    return data
}

async function updateCustomerDetails(customer_id, { first_names, last_name, tel }) {
    const { data, error } = await supabase
        .from('customers')
        .update({
            first_names,
            last_name,
            tel
        })
        .eq('id', customer_id)
        .select().single()

    if (error) throw new Error('Failed to update customer details')

    return data
}

async function getCustomerCurrentOrders(customer_id) {
    if (!customer_id) {
        throw new Error('No customer id provided')
    }

    const { data, error } = await supabase
        .from('orders')
        .select('*')
        .eq('customer_id', customer_id)
        .neq('status', 'COMPLETED')

    if (error) throw new Error('Failed to get customer orders')

    return data
}

async function getCustomerPreviousOrders(customer_id) {
    if (!customer_id) {
        throw new Error('No customer id provided')
    }

    const { data, error } = await supabase
        .from('orders')
        .select('*')
        .eq('customer_id', customer_id)

    if (error) throw new Error('Failed to get customer orders')

    return data
}

async function deleteCustomer(user_id) {
    console.log('deleting customer', user_id)

    const resCustomerTable = await supabase
        .from('customers')
        .update({ user_id: null })
        .eq('user_id', user_id)
        .select('id')

    if (resCustomerTable?.error) {
        console.error('error clearing user_id from customer table', resCustomerTable?.error)
        throw new Error('Failed to delete customer')
    }

    // Stop notifications to their devices, email and phone number.
    for (const table of ['push_tokens', 'notification_preferences']) {
        const { error } = await supabase
            .from(table)
            .delete()
            .in('customer_id', resCustomerTable.data.map(customer => customer.id))
        if (error) console.error(`error removing ${table}`, error)
    }

    const { data, error } = await supabase.auth.admin.deleteUser(user_id)

    if (error) {
        console.error('error deleting user from auth table', error)
        throw new Error('Failed to delete customer')
    }

    return data
}

module.exports = {
    getCustomer, getCustomerById, updateCustomerDetails, getCustomerCurrentOrders, getCustomerPreviousOrders, deleteCustomer,
    userOwnsCustomer
}
