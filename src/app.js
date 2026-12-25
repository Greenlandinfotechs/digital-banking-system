const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');

const config = require('./config');
const healthRoutes = require('./routes/health');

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

// TEMPORARY: delete before committing
const AppError = require('./utils/AppError');
app.get('/api/v1/test/operational', () => { throw AppError.conflict('Customer already has an account'); });
app.get('/api/v1/test/crash', async () => { throw new Error('DB password is secret123'); });

// Must be last: catch unmatched routes, then format every error
app.use(notFound);
app.use(errorHandler);

module.exports = app;