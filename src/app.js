const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');

const config = require('./config');
const healthRoutes = require('./routes/health');

const authRoutes = require('./routes/auth.routes');
const kycRoutes = require('./routes/kyc.routes');
const accountRoutes = require('./routes/account.routes');
const transferRoutes = require('./routes/transfer.routes');
const transactionRoutes = require('./routes/transaction.routes');
const webhookRoutes = require('./routes/webhook.routes');

const notFound = require('./middleware/notFound');
const errorHandler = require('./middleware/errorHandler');

const app = express();

app.disable('x-powered-by');  // don't advertise that we run Express
app.set('trust proxy', 1);    // real client IPs when hosted behind Render's proxy

// Middleware runs top to bottom on every request
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '100kb' }));
if (config.env !== 'test') app.use(morgan(config.isProduction ? 'combined' : 'dev'));

// Routes
app.get('/', (req, res) => res.json({ success: true, message: 'Digital Banking System API' }));
app.use('/api/v1/health', healthRoutes);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/kyc', kycRoutes);
app.use('/api/v1/accounts', accountRoutes);
app.use('/api/v1/transfers', transferRoutes);
app.use('/api/v1/transactions', transactionRoutes);
app.use('/api/v1/webhooks', webhookRoutes);


// Must be last: catch unmatched routes, then format every error
app.use(notFound);
app.use(errorHandler);

module.exports = app;