const express = require('express');
const router = express.Router();

const { requireUser, requireCustomer, requireStaff, paramMustBeCaller } = require('./middleware/auth.js');
const { limit } = require('./middleware/limit.js');

// -- controllers -------------------------------------------------------------------
const orders_controller = require('./controllers/orders.js');
const addresses_controller = require('./controllers/addresses.js');
const menu_controller = require('./controllers/menu.js');
const customers_controller = require('./controllers/customers.js');
const points_controller = require('./controllers/points.js');
const stripe_controller = require('./controllers/stripe.js');
const app_data_controller = require('./controllers/app_data.js');
const notifications_controller = require('./controllers/notifications')
const stop_offers_controller = require('./controllers/stop_offers')
const guests_controller = require('./controllers/guests.js')

// event controllers
const staff_event_controller = require('./controllers/events/staff_event_controller.js');
const customer_event_controller = require('./controllers/events/customer_event_controller.js');

// Access levels (see middleware/auth.js):
//   public    – menu, app data, Stripe publishable key (needed to browse as a guest), stopping offers,
//               and ordering as a guest, which is limited to a few times in ten minutes
//   customer  – the signed-in customer's own data only; IDs come from the auth token
//   staff     – restaurant staff (app_metadata.role = 'staff')


// -- Orders Endpoint ---------------------------------------------------------------
router.post('/orders', requireCustomer, orders_controller.addOrder);
router.get('/orders', requireStaff, orders_controller.getAllOrders);
router.get('/orders/today', requireStaff, orders_controller.getTodayOrders);
router.get('/orders/between', requireStaff, orders_controller.getOrdersBetween); // ?from=&to= (ISO times)
router.get('/orders/open', requireStaff, orders_controller.getOpenOrders); // ?before= (ISO time)
router.post('/orders/bulk-close', requireStaff, orders_controller.bulkCloseOrders);
router.get('/orders/:id', requireUser, orders_controller.getOrderById); // staff, or the order's customer
router.patch('/orders/:id', requireStaff, orders_controller.updateOrderStatus);
router.delete('/orders/:id', requireStaff, orders_controller.deleteOrder);
router.get('/orders/from/:date', requireStaff, orders_controller.getOrdersFromDate);
router.get('/orders/:id/customer', requireStaff, orders_controller.getOrderCustomerDetails);

router.get("/events/staff", requireStaff, staff_event_controller.receiveStaffConnection);
router.get("/events/customer/:customerId", requireCustomer, paramMustBeCaller('customerId'), customer_event_controller.receiveCustomerConnection)

// -- Guests Endpoint ---------------------------------------------------------------
// For the website, where people order without an account.
router.get('/guests/delivers-to/:postcode', guests_controller.deliversTo);
router.post('/guests/orders', limit(5), guests_controller.addOrder); // paid for in cash
router.post('/guests/payments', limit(10), guests_controller.startPayment); // by card: the order is placed once it's paid for
router.post('/guests/payments/finish', limit(30), guests_controller.finishPayment);

// -- Addresses Endpoint ------------------------------------------------------------
router.get('/addresses/customer/:customer_id', requireCustomer, paramMustBeCaller('customer_id'), addresses_controller.getCustomerAddress);
router.get('/addresses/:address_id', requireUser, addresses_controller.getAddress); // staff, or the address's customer
router.post('/addresses', requireCustomer, addresses_controller.addCustomerAddress);
router.patch('/addresses/:address_id', requireCustomer, addresses_controller.updateAddress)
router.delete('/addresses', requireCustomer, addresses_controller.removeCustomerAddress)

// -- Menu Endpoint ------------------------------------------------------------
router.get('/menu/items', menu_controller.getMenuItems);
router.get('/menu/categories', menu_controller.getMenuCategories);

// -- Customer Endpoint ------------------------------------------------------------
router.get('/customers/:customer_uuid', requireCustomer, paramMustBeCaller('customer_uuid', 'user_id'), customers_controller.getCustomer);
router.patch('/customers/:customer_id', requireCustomer, paramMustBeCaller('customer_id'), customers_controller.updateCustomerDetails);
router.get('/customers/previous-orders/:customer_id', requireCustomer, paramMustBeCaller('customer_id'), customers_controller.getCustomerPreviousOrders);
router.get('/customers/current-orders/:customer_id', requireCustomer, paramMustBeCaller('customer_id'), customers_controller.getCustomerCurrentOrders);
router.delete('/customer', requireUser, customers_controller.deleteCustomer);

// -- Points Endpoint ------------------------------------------------------------
// Points are only ever added/spent by the server itself (see order_service), so there is
// deliberately no public endpoint for creating points transactions.
router.get('/points/:customer_id', requireCustomer, paramMustBeCaller('customer_id'), points_controller.getCustomerPointsTransactions);
router.post('/points/validate', requireCustomer, points_controller.validatePoints);

// Stripe Endpoints
router.get('/stripe/keys', stripe_controller.getKeys)
router.post('/stripe/checkout', requireCustomer, stripe_controller.checkout)
router.post('/customer-signup', requireCustomer, stripe_controller.customerSignUp)

// Notifications Endpoint
router.get('/notifications/audience', requireStaff, notifications_controller.getAudience)
router.get('/notifications/:customer_id', requireCustomer, paramMustBeCaller('customer_id'), notifications_controller.getNotifications)
router.post('/notifications/broadcast', requireStaff, notifications_controller.broadcast)
router.put('/push-tokens', requireCustomer, notifications_controller.registerPushToken)
router.delete('/push-tokens', requireCustomer, notifications_controller.removePushToken)
router.get('/notification-preferences', requireCustomer, notifications_controller.getPreferences)
router.patch('/notification-preferences', requireCustomer, notifications_controller.savePreferences)

// The link in every offer sent by email or text. The code in it is all a customer needs to stop them.
router.get('/stop/:channel/:code', stop_offers_controller.askToStop)
router.post('/stop/:channel/:code', stop_offers_controller.stop)

// App Data Endpoint
router.get('/app-data', app_data_controller.getAppData)
router.patch('/app-data/accepting-orders', requireStaff, app_data_controller.setAcceptingOrders)

module.exports = router;
