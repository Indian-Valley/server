const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const router = require('./router.js');
require('dotenv').config();

const app = express();
const URL = process.env.LOCAL_SERVER == "true" ? process.env.LOCAL_SERVER_URL : process.env.SERVER_URL;
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(bodyParser.json());
app.use(router)

app.listen(PORT, () => {
    console.log(`Server is running on ${URL}:${PORT}`);
});