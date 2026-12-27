// Email apps ignore most of modern CSS, so these are built from tables and inline styles.

const FONT = 'font-family: -apple-system, BlinkMacSystemFont, \'Segoe UI\', Roboto, Helvetica, Arial, sans-serif'
const COLOURS = { background: '#EBEEE6', card: '#FAFBF7', field: '#EDF0E8', line: '#DDE2D6', text: '#2C332A', muted: '#636D60', green: '#0F7A4A' }

/** Makes text safe to put in an email: customers and staff can type anything. */
const escape = text => String(text ?? '').replace(/[&<>"']/g, letter => `&#${letter.charCodeAt(0)};`)

const heading = text => `<h1 style="margin: 0 0 8px; font-size: 24px; line-height: 30px;">${text}</h1>`
const paragraph = (text, style = '') => `<p style="margin: 0 0 16px; font-size: 16px; line-height: 24px; ${style}">${text}</p>`

/** The logo, a card with `body` in it, and the small print. `preview` is what an inbox shows after the subject. */
function layout({ preview, body, smallPrint }) {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Indian Valley</title>
</head>
<body style="margin: 0; background: ${COLOURS.background};">
<div style="display: none; max-height: 0; overflow: hidden;">${preview}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: ${COLOURS.background};">
<tr><td align="center" style="padding: 32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 520px; ${FONT}; color: ${COLOURS.text};">
<tr><td align="center" style="padding-bottom: 20px;">
<img src="https://indianvalley.app/apple-touch-icon.png" width="72" height="72" alt="Indian Valley" style="display: block;">
</td></tr>
<tr><td style="padding: 28px 24px 12px; background: ${COLOURS.card}; border-radius: 20px;">
${body}
</td></tr>
<tr><td align="center" style="padding: 20px 16px 0; font-size: 13px; line-height: 20px; color: ${COLOURS.muted};">
Indian Valley, 59 Cotmandene Crescent, Orpington, BR5&nbsp;2RA<br>
${smallPrint}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`
}

module.exports = {
    COLOURS, escape, heading, paragraph, layout
}
