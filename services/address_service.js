const supabase = require('../supabaseClient.js')

async function getCustomerAddress(customer_id) {
    if (!customer_id) {
        throw new Error('No customer id provided')
    }

    const { data, error } = await supabase
    .from('addresses')
    .select('*')
    .eq('customer_id', customer_id)

    if (error) throw new Error('Failed to get customer address')

    return data
}

async function getAddress(address_id) {
    if (!address_id) {
        throw new Error('No address id provided')
    }

    const { data, error } = await supabase
    .from('addresses')
    .select('*')
    .eq('id', address_id)
    .single()

    if (error) {
        console.log(error)
        throw new Error('Failed to get address')
    }

    return data
}

async function addCustomerAddress({ customer_id, line1, line2, town, postcode, delivery_notes, is_default, label }) {
    const supabase_res = await supabase
        .from('addresses')
        .insert({
            customer_id,
            line1,
            line2,
            town,
            postcode,
            delivery_notes,
            label
        })
        .select()
        .single()

    if (supabase_res.error) throw new Error('Failed to add customer address')

    if (is_default === true) {
        const { data, error } = await supabase
            .from('customers')
            .update({
                default_address: supabase_res.data.id
            })
            .eq('id', customer_id)

        if (error) throw new Error('Failed to update default address in customer details')
    }

    return supabase_res.data
}

async function updateAddress({ line1, line2, town, postcode, delivery_notes, is_default, label, customer_id, id }) {
    const supabase_res = await supabase
        .from('addresses')
        .update({
            line1,
            line2,
            town,
            postcode,
            delivery_notes,
            label
        })
        .eq('id', id)
        .select()
        .single()

    if (supabase_res.error) {
        console.log(supabase_res.error)
        throw new Error('Failed to add customer address')
    }

    if (is_default === true) {
        const { data, error } = await supabase
            .from('customers')
            .update({
                default_address: supabase_res.data.id
            })
            .eq('id', customer_id)

        if (error) {
            console.log(error)
            throw new Error('Failed to update customer details')
        }
    }

    return supabase_res.data
}

async function removeCustomerAddress({ line1, line2, town, postcode, delivery_notes, is_default, label, customer_id, id }) {
    console.log({ line1, line2, town, postcode, delivery_notes, is_default, label, customer_id, id })
    const { error } = await supabase
        .from('addresses')
        .update({ 'customer_id': null })
        .eq('id', id)

    if (error) {
        console.log(error)
        throw new Error('Failed to remove customer address')
    }

    if (is_default === true) {
        const { data, error } = await supabase
        .from('customers')
        .update({
            default_address: null
        })
        .eq('id', customer_id)

        if (error) {
            console.log(error)
            throw new Error('Failed to update customer details')
        }
    }

}

module.exports = {
    getCustomerAddress, addCustomerAddress, updateAddress, removeCustomerAddress, getAddress
}
