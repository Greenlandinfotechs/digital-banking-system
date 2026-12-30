const { Router } = require('express');

const controller = require('../controllers/transaction.controller');
const authenticate = require('../middleware/auth');
const validate = require('../middleware/validate');
const schemas = require('../validators/transaction.validator');

const router = Router();

router.use(authenticate);

router.get('/', validate(schemas.list, 'query'), controller.list);
router.get('/:reference', validate(schemas.byReference, 'params'), controller.status);

module.exports = router;