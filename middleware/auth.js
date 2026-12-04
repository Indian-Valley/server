const supabase = require('../supabaseClient.js')

// Authentication: every protected request carries the caller's Supabase access token
// (`Authorization: Bearer <jwt>`). We ask Supabase Auth to validate it, so expired, revoked or
// forged tokens are rejected and we never trust user/customer IDs sent in the request itself.
//
// Authorisation:
//   requireUser     – any signed-in user (req.authUser)
//   requireCustomer – a signed-in user with a customers row (req.authUser, req.customer)
//   requireStaff    – a user whose app_metadata.role is 'staff' (req.authUser). app_metadata can
//                     only be written with the service-role key, so users can't grant it to themselves.

function bearerToken(req) {
    const header = req.headers.authorization || ''
    const [scheme, token] = header.split(' ')
    return scheme === 'Bearer' && token ? token : null
}

function isStaff(user) {
    return user?.app_metadata?.role === 'staff'
}

function unauthorised(res, message = 'Authentication required') {
    return res.status(401).json({ success: false, error: message })
}

function forbidden(res, message = 'You do not have access to this resource') {
    return res.status(403).json({ success: false, error: message })
}

async function authenticate(req) {
    if (req.authUser) return req.authUser

    const token = bearerToken(req)
    if (!token) return null

    const { data, error } = await supabase.auth.getUser(token)
    if (error || !data?.user) return null

    req.authUser = data.user
    return data.user
}

async function requireUser(req, res, next) {
    try {
        const user = await authenticate(req)
        if (!user) return unauthorised(res)
        next()
    } catch (err) {
        console.error('Auth error', err)
        return unauthorised(res)
    }
}

async function requireCustomer(req, res, next) {
    try {
        const user = await authenticate(req)
        if (!user) return unauthorised(res)

        const { data: customer, error } = await supabase
            .from('customers')
            .select('*')
            .eq('user_id', user.id)
            .maybeSingle()

        if (error) {
            console.error('Failed to load customer for user', user.id, error)
            return res.status(500).json({ success: false, error: 'Failed to load customer' })
        }
        if (!customer) return forbidden(res, 'No customer account found for this user')

        req.customer = customer
        next()
    } catch (err) {
        console.error('Auth error', err)
        return unauthorised(res)
    }
}

async function requireStaff(req, res, next) {
    try {
        const user = await authenticate(req)
        if (!user) return unauthorised(res)
        if (!isStaff(user)) return forbidden(res)
        next()
    } catch (err) {
        console.error('Auth error', err)
        return unauthorised(res)
    }
}

// For legacy routes that still carry an ID in the URL: allow the request only if that ID is the
// caller's own. `field` is the customers column the param refers to ('id' or 'user_id').
function paramMustBeCaller(param, field = 'id') {
    return (req, res, next) => {
        if (String(req.params[param]) !== String(req.customer[field])) return forbidden(res)
        next()
    }
}

module.exports = {
    requireUser, requireCustomer, requireStaff, paramMustBeCaller, isStaff, forbidden
}
