const { Router } = require('express');

const controller = require('../controllers/transfer.controller');
const authenticate = require('../middleware/auth');
const validate = require('../middleware/validate');
const { transferLimiter } = require('../middleware/rateLimiter');
const schemas = require('../validators/transfer.validator');

const router = Router();

router.use(authenticate);

router.get('/name-enquiry/:accountNumber', validate(schemas.nameEnquiry, 'params'), controller.nameEnquiry);
router.post('/', transferLimiter, validate(schemas.create), controller.create);

module.exports = router;