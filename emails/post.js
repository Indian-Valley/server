const { COLOURS, escape, heading, paragraph, layout } = require('./layout')

/** Something staff have posted, for a customer who asked for offers by email. `stopLink` turns those off. */
function postEmail({ title, message }, stopLink) {
    const text = escape(message).replace(/\n/g, '<br>')
    return {
        from: 'offers',
        subject: title,
        html: layout({
            preview: escape(message),
            body: heading(escape(title)) + paragraph(text),
            smallPrint: `You asked for offers and news in our app. <a href="${stopLink}" style="color: ${COLOURS.muted};">Unsubscribe</a>`
        }),
        // Adds an Unsubscribe button in Gmail, Apple Mail and others.
        headers: { 'List-Unsubscribe': `<${stopLink}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
    }
}

module.exports = {
    postEmail
}
