const express = require('express');
const redisClient = require('../config/redis');

const router = express.Router();

router.get('/', async (req, res) => {
  try {
    const catalog = await redisClient.get('catalog');
    if (!catalog) {
      return res.status(404).json({ error: 'Catalog not found in Redis, rebuilding...' });
    }
    res.json({ catalog: JSON.parse(catalog) });
  } catch (err) {
    console.error('Error fetching catalog from Redis:', err.message);
    res.status(500).json({ error: 'Failed to fetch catalog', details: err.message });
  }
});

module.exports = router;