const { COLOURS, heading, paragraph, layout } = require('./layout')

/** For customers who've forgotten their password. Supabase sends this one, and fills in the {{ .Token }}. */
const loginCodeEmail = {
    subject: '{{ .Token }} is your Indian Valley login code',
    html: layout({
        preview: 'Enter this code in the app to log in.',
        body: [
            heading('Your login code'),
            paragraph('Enter this in the Indian Valley app to log in. It works for one hour.'),
            paragraph('{{ .Token }}', `padding: 16px; background: ${COLOURS.field}; border-radius: 14px; text-align: center; font-size: 34px; line-height: 42px; font-weight: bold; letter-spacing: 6px;`),
            paragraph('Didn\'t ask for this? You can ignore it, and nobody can log in without the code. Please don\'t share it with anyone.')
        ].join('\n'),
        smallPrint: 'We send this when someone asks to log in with your email address.'
    })
}

module.exports = {
    loginCodeEmail
}
