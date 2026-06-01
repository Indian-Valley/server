const supabase = require('../supabaseClient.js')

async function getCustomerPointsTransactions(customer_id) {
    const { data, error } = await supabase
        .from('points_transactions')
        .select('*')
        .eq('customer_id', customer_id)
        .order('id', {ascending: false})

    if (error) {
        console.log(error)
        throw new Error('Failed to get customer points transactions')
    }

    return data
}

async function validatePoints({ customer_id, points_redeemed }) {

    const { data: current, error: currentError } = await supabase
    .from('customers')
    .select('points_balance')
    .eq('id', customer_id)

    let currentPoints = current[0].points_balance? current[0].points_balance : 0

    if (currentError) {
        console.log(currentError)
        throw new Error('Could not get current points transaction')
    }

    if (!currentPoints || currentPoints < points_redeemed) {
        throw new Error('Not enough points?')
    }

    if (points_redeemed % 500 !== 0) {
        console.log('points_redeemed', points_redeemed)
        throw new Error('Invalid number of points to redeem')
    }

    return { success: true, error: null }
}

async function newPointsTransaction({ customer_id, amount, description, currentPoints= null }) {

    if (currentPoints==null) {
        const { data: current, error: currentError } = await supabase
        .from('customers')
        .select('points_balance')
        .eq('id', customer_id)

        currentPoints = current[0].points_balance? current[0].points_balance : 0
    }
    const balance_after = currentPoints + amount

    const { data, error } = await supabase
        .from('points_transactions')
        .insert({
            customer_id,
            amount,
            balance_after,
            description
        })
        .select('*')
        .single()

    if (error) throw new Error('Failed to create customer points transaction')

    const { data: customer, error: customerError } = await supabase
        .from('customers')
        .update({ points_balance: balance_after })
        .eq('id', customer_id)

    if (customerError) throw new Error('Failed to update customer points balance')

    return data
}

module.exports = {
    getCustomerPointsTransactions, newPointsTransaction, validatePoints
}
