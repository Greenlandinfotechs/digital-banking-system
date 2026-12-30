const { Router } = require('express');

const controller = require('../controllers/webhook.controller');
const validate = require('../middleware/validate');
const schemas = require('../validators/webhook.validator');

const router = Router();

// No customer JWT here: the caller is NIBSS. The secret in the URL proves it.
router.post('/nibss/:secret', validate(schemas.inward), controller.nibssInward);

module.exports = router;