const express = require('express');
const cors = require('cors');
const catalogRouter = require('./routes/catalog');
const tablesRouter = require('./routes/tables');
const dataRouter = require('./routes/data');
const keysRouter = require('./routes/keys');
const healthRouter = require('./routes/health');

const app = express();
app.use(cors());
app.use(express.json());

// Register routes
app.use('/api/catalog', catalogRouter);
app.use('/api/tables', tablesRouter);
app.use('/api/data/query', dataRouter);
app.use('/api/keys', keysRouter);
app.use('/api/payment', keysRouter);
app.use('/health', healthRouter);

// Catch-all for undefined routes
app.use((req, res) => {
  res.status(404).json({ error: `Cannot ${req.method} ${req.originalUrl}` });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(500).json({ error: 'Internal server error', details: err.message });
});

module.exports = app;