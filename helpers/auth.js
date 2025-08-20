const redisClient = require('../config/redis');
const { v4: uuidv4 } = require('uuid');

// Hardcoded super key (unlimited)
const SUPER_KEY = 'super-admin-key';

// Middleware to check API key
const apiKeyMiddleware = async (req, res, next) => {
  const apiKey = req.headers['x-api-key'];
  if (!apiKey) return res.status(401).json({ error: 'API key required' });

  if (apiKey === SUPER_KEY) return next(); // Unlimited access for super key

  try {
    const keyData = await redisClient.get(`api_key:${apiKey}`);
    if (!keyData) return res.status(401).json({ error: 'Invalid API key' });
    const { usage } = JSON.parse(keyData);
    if (usage <= 0) return res.status(429).json({ error: 'Usage limit exceeded' });
    await redisClient.set(`api_key:${apiKey}`, JSON.stringify({ usage: usage - 1 }));
    next();
  } catch (err) {
    console.error('API key middleware error:', err);
    res.status(500).json({ error: 'Internal server error', details: err.message });
  }
};

// Generate API key with limit (default 100)
const generateApiKey = async (limit = 100) => {
  const key = uuidv4();
  await redisClient.set(`api_key:${key}`, JSON.stringify({ usage: limit }));
  return key;
};

// Mock upgrade key limit (set to unlimited)
const mockUpgradeKey = async (key) => {
  const keyData = await redisClient.get(`api_key:${key}`);
  if (!keyData) throw new Error('Invalid API key');
  await redisClient.set(`api_key:${key}`, JSON.stringify({ usage: Infinity }));
};

module.exports = { apiKeyMiddleware, generateApiKey, mockUpgradeKey };