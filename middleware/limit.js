const TEN_MINUTES = 10 * 60 * 1000

/**
 * Who's asking. Render is behind Cloudflare, which puts the real address in a header of its own. The
 * other header can be made up, so it's only for when that one's missing. A home with IPv6 has a whole
 * range of addresses that start the same, so only the start of those counts.
 */
function whoIs(req) {
    const address = req.get('cf-connecting-ip') ?? req.get('x-forwarded-for')?.split(',')[0].trim() ?? req.ip
    return address.includes(':') ? address.split(':').slice(0, 4).join(':') : address
}

/**
 * Lets someone do something `most` times in ten minutes. For what anyone can do without signing in.
 * Whatever is refused for another reason doesn't count, so that a mistake can always be put right.
 */
function limit(most) {
    const times = new Map()
    setInterval(() => times.clear(), TEN_MINUTES).unref()

    return (req, res, next) => {
        const who = whoIs(req)
        const count = times.get(who) ?? 0
        if (count >= most) {
            return res.status(429).json({ success: false, error: 'That\'s a lot in a short time. Please wait a few minutes, or call us on 020 8300 9099.' })
        }

        times.set(who, count + 1)
        res.on('finish', () => {
            if (res.statusCode >= 400) times.set(who, Math.max(0, (times.get(who) ?? 0) - 1))
        })
        next()
    }
}

module.exports = {
    limit
}
