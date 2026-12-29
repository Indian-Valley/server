const { COLOURS, escape, heading, paragraph, layout } = require('./layout')

const PHONE = '020 8300 9099'
const SMALL_WORDS = ['and', 'for', 'in', 'of', 'or', 'the', 'with']

const money = amount => `£${Number(amount).toFixed(2)}`

// The menu is in capitals, which suits the kitchen: "KING PRAWN KORMA" -> "King Prawn Korma".
const dishName = name => name.trim().split(/\s+/).map((word, i) => {
    if (/\d/.test(word)) return word // sizes: (330ml), (1.25L)
    const lower = word.toLowerCase()
    return i > 0 && SMALL_WORDS.includes(lower) ? lower : lower.replace(/[a-z]/, letter => letter.toUpperCase())
}).join(' ')

const londonTime = date => new Date(date).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' })

// An order that came in after last orders is for the next day.
function dueTime({ target_time, created_at, is_asap }) {
    const due = target_time.slice(0, 5)
    return `${is_asap ? 'around ' : ''}${due}${due < londonTime(created_at) ? ' tomorrow' : ''}`
}

/** "Paid with Visa ending 4242.", "Paid with Apple Pay (Visa ending 4242).", "Paid with Klarna." */
function paidWith({ method, last4, wallet } = {}) {
    const card = method && `${method} ending ${last4}`
    if (!card && !wallet) return 'Paid online.'
    return `Paid with ${wallet && card ? `${wallet} (${card})` : wallet ?? card}.`
}

const row = (label, amount, style = '') => `<tr>
<td style="padding: 5px 12px 5px 0; ${style}">${label}</td>
<td align="right" valign="top" style="padding: 5px 0; white-space: nowrap; ${style}">${amount}</td>
</tr>`

const table = rows => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom: 16px; padding-top: 11px; border-top: 1px solid ${COLOURS.line}; font-size: 15px; line-height: 22px;">
${rows.join('\n')}
</table>`

const SMALL_PRINT = 'You can turn off receipts in the app, in More &gt; Settings.'

/** What customers are emailed as soon as they've ordered. `address` is null for collection. */
function receiptEmail(order, firstName, address, smallPrint = SMALL_PRINT) {
    const { id, items, other, total_price: total, is_delivery: isDelivery, payment_method: payment, notes } = order

    const costs = [
        ['Subtotal', other['Subtotal']],
        ['Delivery', other['Delivery Fee']],
        ['Service fee', other['Service Fee']],
        ['Discount', -other['Discounts']],
        ['Rewards points', -other['Points Redeemed'] / 100]
    ].filter(([, amount]) => amount)

    const where = address ?
        [address.line1, address.line2, address.town, address.postcode].filter(Boolean).map(escape).join(', ')
            .replace(/ (\S+)$/, '&nbsp;$1') : // so the postcode stays on one line
        '59 Cotmandene Crescent, Orpington, BR5&nbsp;2RA'

    const body = [
        heading(`Thank you${firstName ? `, ${escape(firstName)}` : ''}!`),
        paragraph(`We've got your order, and it should be ${isDelivery ? 'with you' : 'ready to collect'} <b>${dueTime(order)}</b>.`),
        paragraph(`<b>${isDelivery ? 'Delivery to' : 'Collect from'}</b><br>${where}`),
        table(items.map(({ name, quantity, price }) => row(`<b>${quantity} ×</b> ${escape(dishName(name))}`, money(price * quantity)))),
        table([
            ...costs.map(([label, amount]) => row(label, `${amount < 0 ? '−' : ''}${money(Math.abs(amount))}`, `color: ${COLOURS.muted};`)),
            row('Total', money(total), 'font-size: 18px; line-height: 26px; font-weight: bold;')
        ]),
        paragraph(payment === 'CARD' ? paidWith(other['Payment']) : `To pay in cash when you ${isDelivery ? 'get' : 'collect'} it.`),
        other['Points Earned'] ? paragraph(`You've earned <b>${other['Points Earned']} rewards points</b> with this order.`) : '',
        notes ? paragraph(`<b>Your notes</b><br>${escape(notes).replace(/\n+/g, '<br>')}`) : '',
        paragraph(`Need to change something? Call us on <a href="tel:+442083009099" style="color: ${COLOURS.green};">${PHONE}</a>.`)
    ].join('\n')

    return {
        from: 'orders',
        subject: `Your Indian Valley order #${id}`,
        html: layout({
            preview: `${isDelivery ? 'Delivery' : 'Collection'} ${dueTime(order)}, ${money(total)}`,
            body,
            smallPrint
        })
    }
}

module.exports = {
    receiptEmail
}
