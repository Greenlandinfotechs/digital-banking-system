const { Router } = require('express');
const db = require('../db/knex');

const router = Router();

router.get('/', async (req, res) => {
  let database = 'up';
  try {
    await db.raw('select 1');
  } catch {
    database = 'down';
  }
  const ok = database === 'up';
  res.status(ok ? 200 : 503).json({
    success: ok,
    data: {
      status: ok ? 'ok' : 'degraded',
      database,
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    },
  });
});

module.exports = router;