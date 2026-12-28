const { Router } = require('express');

const controller = require('../controllers/kyc.controller');
const validate = require('../middleware/validate');
const authenticate = require('../middleware/auth');
const { kycLimiter } = require('../middleware/rateLimiter');
const schemas = require('../validators/kyc.validator');

const router = Router();

router.post('/verify', authenticate, kycLimiter, validate(schemas.verify), controller.verify);

module.exports = router;