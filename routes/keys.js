const express = require('express');
const { apiKeyMiddleware, generateApiKey, mockUpgradeKey } = require('../helpers/auth');
const redisClient = require('../config/redis');

const router = express.Router();

// Protect with middleware
router.use(apiKeyMiddleware);

// Generate API key
router.post('/generate', async (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object') {
      return res.status(400).json({ error: 'Invalid request body', details: 'Request body must be a JSON object' });
    }
    const { limit = 100 } = req.body;
    if (typeof limit !== 'number' || limit <= 0) {
      return res.status(400).json({ error: 'Invalid limit', details: 'Limit must be a positive number' });
    }
    const apiKey = await generateApiKey(limit);
    res.json({ apiKey });
  } catch (err) {
    console.error('Error generating API key:', err);
    res.status(500).json({ error: 'Failed to generate API key', details: err.message });
  }
});

// Mock payment upgrade
router.post('/mock-upgrade', async (req, res) => {
  try {
    if (!req.body || !req.body.apiKey) {
      return res.status(400).json({ error: 'Invalid request body', details: 'apiKey is required' });
    }
    const { apiKey } = req.body;
    await mockUpgradeKey(apiKey);
    res.json({ message: 'API key upgraded to unlimited usage' });
  } catch (err) {
    console.error('Error upgrading API key:', err);
    res.status(500).json({ error: 'Failed to upgrade API key', details: err.message });
  }
});

module.exports = router;