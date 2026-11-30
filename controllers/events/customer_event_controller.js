let customerClients = {}
// customerID -> array of connections (in-case of access from multiple devices/tabs)

// Auth: the route requires the signed-in customer, and :customerId must be their own id.
async function receiveCustomerConnection(req, res) {
    const customerId = String(req.customer.id)

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    customerClients[customerId] = [...(customerClients[customerId] || []), res]

    console.log(`Customer connected: ${customerId}`);

    req.on("close", () => {
        console.log(`Customer disconnected: ${customerId}`);
        // Remove only this connection; the customer may still be connected on another device.
        const remaining = (customerClients[customerId] || []).filter(conn => conn !== res)
        if (remaining.length > 0) customerClients[customerId] = remaining
        else delete customerClients[customerId]
    });
}

// Function to send events to specific customers
const sendEventToCustomer = (customerId, event) => {
    const clientConnections = customerClients[String(customerId)];

    if (!clientConnections) {
        console.log(`No active connections for customer: ${customerId}`);
        return false
    }

    clientConnections.forEach(res => res.write(`data: ${JSON.stringify(event)}\n\n`));
    return true
}

module.exports = {
    receiveCustomerConnection, sendEventToCustomer
}
