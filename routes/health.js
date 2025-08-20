const express = require('express');
const pool = require('../config/db');
const redisClient = require('../config/redis');

const router = express.Router();

router.get('/', async (req, res) => {
  try {
    // Check PostgreSQL
    await pool.query('SELECT 1');
    
    // Check Redis
    const redisResponse = await redisClient.ping();
    if (redisResponse !== 'PONG') {
      throw new Error('Redis PING failed');
    }

    res.json({ status: 'healthy', message: 'PostgreSQL and Redis are connected' });
  } catch (err) {
    console.error('Health check failed:', err.message);
    res.status(500).json({ status: 'unhealthy', error: 'Health check failed', details: err.message });
  }
});

module.exports = router;