const app = require('./app');
const config = require('./config');
const db = require('./db/knex');

async function start() {
  try {
    await db.raw('select 1');
    console.log('Database connected');
  } catch (err) {
    console.error('Could not connect to the database:', err.message);
    process.exit(1);
  }

  const server = app.listen(config.port, () => {
    console.log(`Server running on http://localhost:${config.port} (${config.env})`);
  });

  // Graceful shutdown: finish in-flight requests, then close DB connections
  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down gracefully`);
    server.close(async () => {
      await db.destroy();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start();