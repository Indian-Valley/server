const supabase = require('../supabaseClient.js')

const STILL_IN_USE = '23503' // the database's code for refusing to delete something

const validPostCodes = ['br5', 'br6', 'br7', 'br8', 'br1', 'br2', 'se9', 'da14','da5']

async function addressBelongsTo(address_id, customer_id) {
    if (address_id == null || customer_id == null) return false

    const { data, error } = await supabase
        .from('addresses')
        .select('id')
        .eq('id', address_id)
        .eq('customer_id', customer_id)
        .maybeSingle()

    if (error) {
        console.log(error)
        return false
    }
    return !!data
}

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

function postCodeValid(post_code) {
    const pc = post_code.trim().toLowerCase()
    for (const validPC of validPostCodes) {
        if (pc.startsWith(validPC)) {
            return true
        }
    }
    return false
}

async function addCustomerAddress({ customer_id, line1, line2, town, postcode, delivery_notes, is_default, label }) {
    if (!line1) {
        throw new Error('Missing Required Field: Address Line 1')
    }
    if (!town) {
        throw new Error('Missing Required Field: Address Town')
    }
    if (!postcode) {
        throw new Error('Missing Required Field: Postcode')
    }

    if (postCodeValid(postcode) === false) {
        throw new Error("Sorry, it doesn't seem like we deliver here")
    }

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
    // Same delivery-area rule as when adding, so an address can't be edited to somewhere we don't deliver.
    if (postcode !== undefined && postCodeValid(postcode) === false) {
        throw new Error("Sorry, it doesn't seem like we deliver here")
    }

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

async function removeCustomerAddress({ id, customer_id }) {
    const { error: defaultError } = await supabase
        .from('customers')
        .update({ default_address: null })
        .eq('id', customer_id)
        .eq('default_address', id)

    if (defaultError) {
        console.log(defaultError)
        throw new Error('Failed to update customer details')
    }

    // The database refuses if an order went there. The order keeps the address, but it's no longer theirs.
    let { error } = await supabase.from('addresses').delete().eq('id', id)
    if (error?.code === STILL_IN_USE) {
        ({ error } = await supabase.from('addresses').update({ customer_id: null }).eq('id', id))
    }

    if (error) {
        console.log(error)
        throw new Error('Failed to remove customer address')
    }
}

module.exports = {
    getCustomerAddress, addCustomerAddress, updateAddress, removeCustomerAddress, getAddress, addressBelongsTo, postCodeValid
}
