const SMS_URL = 'https://api.thesmsworks.co.uk/v1'
const SENDER = 'IndValley' // at most 11 letters, so the whole name doesn't fit
const BATCH_SIZE = 5000 // The SMS Works' limit per request

const canText = () => Boolean(process.env.SMS_WORKS_TOKEN)

/** "07700 900123" -> "447700900123". Null for anything that isn't a UK mobile, as only those can be texted. */
function toMobile(tel) {
    const number = String(tel ?? '').replace(/\D/g, '').replace(/^(00)?44/, '').replace(/^0/, '')
    return /^7[1-57-9]\d{8}$/.test(number) ? `44${number}` : null // 070 and 076 aren't mobiles
}

// Texts have a small alphabet. One letter from outside it, such as an emoji or a curly quote, makes
// the whole text cost more than twice as much.
const NOT_IN_TEXTS = /[^\w\s@£$¥èéùìòÇØøÅåÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà^{}\\[~\]|€]/g

const simplify = text => text
    .normalize('NFKC') // "½" -> "1⁄2", "…" -> "..."
    .replace(/[‘’]/g, '\'')
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/⁄/g, '/')
    .replace(NOT_IN_TEXTS, '')
    .replace(/ {2,}/g, ' ')
    .trim()

async function post(path, body) {
    const res = await fetch(SMS_URL + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: process.env.SMS_WORKS_TOKEN },
        body: JSON.stringify(body)
    })
    if (!res.ok) throw new Error((await res.json()).message)
}

const toMessage = ({ to, text }) => ({ sender: SENDER, destination: to, content: simplify(`Indian Valley: ${text}`) })

// Neither of these throws, because a text is always an extra on top of what's in the app.

/** Send one text that's only useful now. It's dropped if the phone stays off for an hour. */
async function sendText(text) {
    try {
        await post('/message/send', { ...toMessage(text), validity: 60 })
    } catch (err) {
        console.error('Failed to send a text', err)
    }
}

/** Send many texts at once: [{ to, text }]. Returns how many were accepted. */
async function sendTexts(texts) {
    let accepted = 0
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
        const batch = texts.slice(i, i + BATCH_SIZE)
        try {
            await post('/batch/any', { messages: batch.map(toMessage) })
            accepted += batch.length
        } catch (err) {
            console.error(`Failed to send ${batch.length} text(s)`, err)
        }
    }
    return accepted
}

module.exports = {
    canText, toMobile, sendText, sendTexts
}
