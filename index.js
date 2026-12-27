const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const router = require('./router.js');
const { finishDeletedAccounts } = require('./services/delete_account_service.js');
require('dotenv').config();

const app = express();
const URL = process.env.LOCAL_SERVER === "true"? process.env.LOCAL_SERVER_URL : process.env.SERVER_URL;
const PORT = process.env.PORT || 3000;
const HOUR = 60 * 60 * 1000;

// Middleware
app.use(cors());
app.use(bodyParser.json());
app.use(router)

app.listen(PORT, () => {
    console.log(`Server is running on ${URL}:${PORT}`);

    // Only on Render, as the .env on a computer may be for a different Stripe account.
    if (process.env.RENDER) {
        const finish = () => finishDeletedAccounts().catch(err => console.error('Failed to finish deleted accounts', err));
        finish();
        setInterval(finish, HOUR);
    }
});