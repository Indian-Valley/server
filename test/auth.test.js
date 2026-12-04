// Unit tests for middleware/auth.js with a stubbed Supabase client (no network or database).
// Run with: npm test
const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

// --- Stub ../supabaseClient.js before loading the middleware --------------------------------
const users = {
    'customer-token': { id: 'user-1', email: 'c@example.com', app_metadata: {} },
    'staff-token': { id: 'user-2', email: 's@example.com', app_metadata: { role: 'staff' } },
    'no-customer-token': { id: 'user-3', email: 'n@example.com', app_metadata: {} },
}
const customersByUserId = { 'user-1': { id: 10, user_id: 'user-1', stripe_id: 'cus_1' } }

const supabaseStub = {
    auth: {
        getUser: async token => users[token]
            ? { data: { user: users[token] }, error: null }
            : { data: { user: null }, error: new Error('invalid token') }
    },
    from: () => {
        let userId
        const query = {
            select: () => query,
            eq: (_col, value) => { userId = value; return query },
            maybeSingle: async () => ({ data: customersByUserId[userId] ?? null, error: null })
        }
        return query
    }
}
require.cache[path.resolve(__dirname, '../supabaseClient.js')] = {
    id: 'supabaseClient', loaded: true, exports: supabaseStub
}

const { requireUser, requireCustomer, requireStaff, paramMustBeCaller } = require('../middleware/auth.js')

// --- Helpers --------------------------------------------------------------------------------
function makeReq(token, params = {}) {
    return { headers: token ? { authorization: `Bearer ${token}` } : {}, params }
}

function run(middleware, req) {
    return new Promise(resolve => {
        const res = {
            statusCode: 200,
            status(code) { this.statusCode = code; return this },
            json(body) { resolve({ status: this.statusCode, body, nextCalled: false }) }
        }
        Promise.resolve(middleware(req, res, () => resolve({ status: 200, nextCalled: true }))).catch(err => {
            resolve({ status: 500, error: err })
        })
    })
}

// --- Tests ----------------------------------------------------------------------------------
test('requireUser rejects missing and invalid tokens', async () => {
    assert.equal((await run(requireUser, makeReq(null))).status, 401)
    assert.equal((await run(requireUser, makeReq('forged'))).status, 401)
})

test('requireUser accepts a valid token and sets req.authUser', async () => {
    const req = makeReq('customer-token')
    const result = await run(requireUser, req)
    assert.equal(result.nextCalled, true)
    assert.equal(req.authUser.id, 'user-1')
})

test('requireCustomer loads the caller\'s customer row', async () => {
    const req = makeReq('customer-token')
    const result = await run(requireCustomer, req)
    assert.equal(result.nextCalled, true)
    assert.equal(req.customer.id, 10)
})

test('requireCustomer rejects a user without a customer row', async () => {
    assert.equal((await run(requireCustomer, makeReq('no-customer-token'))).status, 403)
})

test('requireStaff only allows users with the staff role', async () => {
    assert.equal((await run(requireStaff, makeReq(null))).status, 401)
    assert.equal((await run(requireStaff, makeReq('customer-token'))).status, 403)
    assert.equal((await run(requireStaff, makeReq('staff-token'))).nextCalled, true)
})

test('paramMustBeCaller blocks access to another customer\'s id', async () => {
    const own = makeReq('customer-token', { customer_id: '10' })
    own.customer = customersByUserId['user-1']
    assert.equal((await run(paramMustBeCaller('customer_id'), own)).nextCalled, true)

    const other = makeReq('customer-token', { customer_id: '11' })
    other.customer = customersByUserId['user-1']
    assert.equal((await run(paramMustBeCaller('customer_id'), other)).status, 403)
})

test('paramMustBeCaller can compare against user_id', async () => {
    const req = makeReq('customer-token', { customer_uuid: 'user-1' })
    req.customer = customersByUserId['user-1']
    assert.equal((await run(paramMustBeCaller('customer_uuid', 'user_id'), req)).nextCalled, true)

    req.params.customer_uuid = 'user-999'
    assert.equal((await run(paramMustBeCaller('customer_uuid', 'user_id'), req)).status, 403)
})
