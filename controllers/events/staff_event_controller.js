// Store connected clients
let staffClients = []

// Sent to every till now and then, so that one whose connection has silently died can tell, and so
// that nothing between here and there closes it for being quiet.
const PING_INTERVAL = 20_000

const PING = 'data: {"type":"PING"}\n\n'

const ping = () => staffClients.forEach(client => client.write(PING))
setInterval(ping, PING_INTERVAL).unref()

async function receiveStaffConnection(req, res) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.write(PING) // so the till knows it's connected, rather than at the first event

    staffClients.push(res)
    console.log(`Staff app connected (${staffClients.length} now)`);

    req.on('close', () => {
        staffClients = staffClients.filter(client => client !== res);
        console.log(`Staff app disconnected (${staffClients.length} now)`);
    })
}

// Function to send events to clients
const sendEventToStaff = (event) => {
    // Only its type is logged: an order comes with the customer's phone number and address.
    console.log(`Sending ${event.type} to ${staffClients.length} staff app(s)`)
    staffClients.forEach(client => client.write(`data: ${JSON.stringify(event)}\n\n`));
};

module.exports = {
    receiveStaffConnection, sendEventToStaff, ping
}
