const { Router } = require('express');

const controller = require('../controllers/account.controller');
const authenticate = require('../middleware/auth');

const router = Router();

router.use(authenticate); // every account route needs a logged-in customer

router.post('/', controller.open);
router.get('/me', controller.me);
router.get('/me/balance', controller.balance);

module.exports = router;