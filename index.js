const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const router = require('./router.js');
const { finishDeletedAccounts, eraseOldGuests } = require('./services/delete_account_service.js');
const { finishPayments } = require('./services/guest_service.js');
require('dotenv').config();

const app = express();
const URL = process.env.LOCAL_SERVER === "true"? process.env.LOCAL_SERVER_URL : process.env.SERVER_URL;
const PORT = process.env.PORT || 3000;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

// Middleware
app.use(cors());
app.use(bodyParser.json());
app.use(router)

app.listen(PORT, () => {
    console.log(`Server is running on ${URL}:${PORT}`);

    // Only on Render, as the .env on a computer may be for a different Stripe account.
    if (process.env.RENDER) {
        const every = (time, job) => {
            const run = () => job().catch(err => console.error(`${job.name} failed`, err));
            run();
            setInterval(run, time);
        };
        every(HOUR, finishDeletedAccounts);
        every(HOUR, eraseOldGuests);
        every(MINUTE, finishPayments);
    }
});