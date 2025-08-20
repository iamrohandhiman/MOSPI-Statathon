const { validateEnv } = require('./config/env');
const pool = require('./config/db');
const redisClient = require('./config/redis');
const { buildCatalog } = require('./helpers/tables');
const app = require('./app');

// Mock catalog for fallback
const mockCatalog = {
  perfv: [
    { column_name: 'state_per_fv', data_type: 'text' },
    { column_name: 'year', data_type: 'integer' },
    { column_name: 'b4q5_per_fv', data_type: 'text' },
    { column_name: 'b4q6_per_fv', data_type: 'integer' }
  ],
  hhfv: [
    { column_name: 'FI_hh_fv', data_type: 'text' },
    { column_name: 'b3q1_hh_fv', data_type: 'integer' }
  ]
};

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('Received SIGINT, shutting down gracefully...');
  await pool.end();
  if (redisClient.isOpen) await redisClient.quit();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('Received SIGTERM, shutting down gracefully...');
  await pool.end();
  if (redisClient.isOpen) await redisClient.quit();
  process.exit(0);
});

// Spinner function for animations
const spinner = (message, duration) => {
  const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  let i = 0;
  const interval = setInterval(() => {
    process.stdout.write(`\r${frames[i++ % frames.length]} ${message}`);
  }, 80);

  return new Promise(resolve => setTimeout(() => {
    clearInterval(interval);
    process.stdout.write(`\rDone: ${message}\n`);
    resolve();
  }, duration));
};

// Initialization function
async function init() {
  try {
    validateEnv();

    await spinner('Connecting to PostgreSQL database', 1000);
    await pool.query('SELECT 1');

    await spinner('Connecting to Redis', 1000);
    await redisClient.connect();

    await spinner('Building and storing catalog', 2000);
    const catalog = await buildCatalog();
    await redisClient.set('catalog', JSON.stringify(catalog));
    console.log('Catalog built and stored in Redis');

    const PORT = process.env.PORT || 3000;
    app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
  } catch (err) {
    console.error('Initialization error:', err.message);
    console.log('Using mock catalog for demo');
    await redisClient.set('catalog', JSON.stringify(mockCatalog));
    const PORT = process.env.PORT || 3000;
    app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
  }
}

init();