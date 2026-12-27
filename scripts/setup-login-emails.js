// Has Supabase send the code for a forgotten password from indianvalley.app, through Resend. Run it
// again after changing emails/login_code.js.
//
//   SUPABASE_ACCESS_TOKEN=sbp_... node scripts/setup-login-emails.js
//
// The token is from https://supabase.com/dashboard/account/tokens and can be deleted afterwards. The
// rest comes from .env: RESEND_API_KEY and SUPABASE_URL. indianvalley.app has to be verified in Resend.

require('dotenv').config()
const { loginCodeEmail } = require('../emails/login_code')

const HOUR = 60 * 60

async function main() {
    const { SUPABASE_ACCESS_TOKEN, SUPABASE_URL, RESEND_API_KEY } = process.env
    if (!SUPABASE_ACCESS_TOKEN || !RESEND_API_KEY) {
        console.error('SUPABASE_ACCESS_TOKEN and RESEND_API_KEY are both needed. See the top of this file.')
        process.exit(1)
    }

    const project = new URL(SUPABASE_URL).hostname.split('.')[0]
    const res = await fetch(`https://api.supabase.com/v1/projects/${project}/config/auth`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SUPABASE_ACCESS_TOKEN}` },
        body: JSON.stringify({
            smtp_host: 'smtp.resend.com',
            smtp_port: '465',
            smtp_user: 'resend',
            smtp_pass: RESEND_API_KEY,
            smtp_admin_email: 'login@indianvalley.app',
            smtp_sender_name: 'Indian Valley',
            rate_limit_email_sent: 30, // an hour, for all customers together
            mailer_otp_exp: HOUR, // as the email says
            mailer_subjects_magic_link: loginCodeEmail.subject,
            mailer_templates_magic_link_content: loginCodeEmail.html
        })
    })
    if (!res.ok) throw new Error(`Supabase said ${res.status}: ${await res.text()}`)

    const { smtp_host, smtp_admin_email, mailer_subjects_magic_link } = await res.json()
    console.log(`Done. Supabase now sends "${mailer_subjects_magic_link}" from ${smtp_admin_email} through ${smtp_host}.`)
}

main().catch(err => {
    console.error(err)
    process.exit(1)
})
