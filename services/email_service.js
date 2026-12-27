const RESEND_URL = 'https://api.resend.com/emails/batch'
const BATCH_SIZE = 100 // Resend's limit per request

// Nobody reads what's sent to indianvalley.app, so replies go to the restaurant's own inbox.
const REPLY_TO = 'indianvalleyorpington@gmail.com'

const canEmail = () => Boolean(process.env.RESEND_API_KEY)

/**
 * Send emails: [{ from, to, subject, html, headers }], where `from` is the part before
 * @indianvalley.app. Never throws, because an email is always an extra on top of what's in the app.
 * Returns how many were accepted.
 */
async function sendEmails(emails) {
    let accepted = 0
    for (let i = 0; i < emails.length; i += BATCH_SIZE) {
        const batch = emails.slice(i, i + BATCH_SIZE).map(({ from, ...email }) => ({
            from: `Indian Valley <${from}@indianvalley.app>`, reply_to: REPLY_TO, ...email
        }))
        try {
            const res = await fetch(RESEND_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
                body: JSON.stringify(batch)
            })
            const { data, message } = await res.json()
            if (!Array.isArray(data)) throw new Error(message)
            accepted += data.length
        } catch (err) {
            console.error(`Failed to send ${batch.length} email(s)`, err)
        }
    }
    return accepted
}

module.exports = {
    canEmail, sendEmails
}
