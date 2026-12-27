const { stopOffers } = require('../services/preference_service')

// The word for each channel, which is also the only values allowed in the link.
const CHANNELS = { email: 'email', sms: 'text' }

const page = (title, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} - Indian Valley</title>
<style>
body { margin: 0; padding: 15vh 24px 24px; background: #EBEEE6; color: #2C332A; font: 17px/26px -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; text-align: center; }
h1 { margin: 0 0 8px; font-size: 26px; line-height: 32px; }
button { margin-top: 12px; padding: 14px 28px; border: 0; border-radius: 25px; background: #0F814E; color: #fff; font: bold 16px -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; cursor: pointer; }
</style>
</head>
<body>
<h1>${title}</h1>
${body}
</body>
</html>`

const badLink = res => res.status(404).send(page('This link doesn\'t work', '<p>You can turn offers off in the Indian Valley app, in More &gt; Settings.</p>'))

// Only asks, as email apps and virus scanners open links by themselves.
function askToStop(req, res) {
    const channel = Object.hasOwn(CHANNELS, req.params.channel) && CHANNELS[req.params.channel]
    if (!channel) return badLink(res)
    return res.send(page(
        `Stop offers by ${channel}?`,
        `<p>You'll still hear about your own orders.</p><form method="post"><button>Stop offers by ${channel}</button></form>`
    ))
}

// The button above, or the Unsubscribe button that email apps show.
async function stop(req, res) {
    const { channel, code } = req.params
    if (!Object.hasOwn(CHANNELS, channel)) return badLink(res)
    try {
        if (!(await stopOffers(channel, code))) return badLink(res)
        return res.send(page('Done', `<p>We won't send you offers by ${CHANNELS[channel]} any more.</p><p>If you change your mind, you can turn them back on in the app.</p>`))
    } catch (err) {
        console.error(err)
        return res.status(500).send(page('That didn\'t work', '<p>Please try again in a moment.</p>'))
    }
}

module.exports = {
    askToStop, stop
}
