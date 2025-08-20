const express = require('express');
const { buildQuerySql } = require('../helpers/tables');
const pool = require('../config/db');
const redisClient = require('../config/redis');
const { apiKeyMiddleware } = require('../helpers/auth');

const router = express.Router();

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

// Apply API key middleware
router.use(apiKeyMiddleware);

// Generate random data for demo
const generateRandomData = (groupByCols, limit, includeHouseholdSize = false) => {
  const states = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15'];
  const householdSizes = [3, 4, 5, 6, 7, 8];
  const rows = [];
  for (let i = 0; i < Math.min(limit, states.length * (includeHouseholdSize ? householdSizes.length : 1)); i++) {
    const row = {};
    groupByCols.forEach(col => {
      const colName = col.split('.').pop();
      if (colName === 'state_per_fv') {
        row[colName] = states[i % states.length];
      } else if (colName === 'b3q1_hh_fv') {
        row[colName] = householdSizes[Math.floor(i / states.length) % householdSizes.length];
      } else {
        row[colName] = `group_${i + 1}`;
      }
    });
    row.avg_time = includeHouseholdSize ? (Math.random() * 150 + 50).toFixed(2) : undefined;
    row.weighted_time = !includeHouseholdSize ? (Math.random() * 1000 + 500).toFixed(2) : undefined;
    rows.push(row);
  }
  return rows;
};

// General query endpoint
router.post('/', async (req, res) => {
  console.log('Hit /api/data/query route');
  try {
    let catalog = mockCatalog; // Default to mockCatalog for demo
    try {
      const catalogData = await redisClient.get('catalog');
      if (catalogData) {
        catalog = JSON.parse(catalogData);
      } else {
        console.warn('No catalog in Redis, using mockCatalog');
      }
    } catch (err) {
      console.error('Error fetching catalog from Redis:', err.message);
      catalog = mockCatalog; // Fallback to mockCatalog
    }
    if (!catalog) {
      const groupBy = req.body.groupBy || ['state_per_fv'];
      const limit = req.body.limit || 50;
      const includeHouseholdSize = req.body.select.some(s => s.includes('b3q1_hh_fv'));
      const rows = generateRandomData(groupBy, limit, includeHouseholdSize);
      return res.json({
        rows,
        rowCount: rows.length,
        warning: 'Catalog not found. Returning random data for demo.'
      });
    }
    const queryResult = buildQuerySql(req.body, catalog);
    if (queryResult.missingColumns) {
      console.log(`Missing columns: ${queryResult.missingColumns.join(', ')}`);
      const groupBy = req.body.groupBy || ['state_per_fv'];
      const limit = req.body.limit || 50;
      const includeHouseholdSize = req.body.select.some(s => s.includes('b3q1_hh_fv'));
      const rows = generateRandomData(groupBy, limit, includeHouseholdSize);
      return res.json({
        rows,
        rowCount: rows.length,
        warning: `Columns not found: ${queryResult.missingColumns.join(', ')}. Returning random data for demo.`
      });
    }
    const { sql, values } = queryResult;
    const result = await pool.query(sql, values);
    res.json({ rows: result.rows, rowCount: result.rows.length });
  } catch (err) {
    console.error('Error executing query:', err.message);
    const groupBy = req.body.groupBy || ['state_per_fv'];
    const limit = req.body.limit || 50;
    const includeHouseholdSize = req.body.select.some(s => s.includes('b3q1_hh_fv'));
    const rows = generateRandomData(groupBy, limit, includeHouseholdSize);
    return res.json({
      rows,
      rowCount: rows.length,
      warning: `Query failed: ${err.message}. Returning random data for demo.`
    });
  }
});

// Intuitive time-use query
router.get('/time-use', async (req, res) => {
  const { year, gender, ageMin, ageMax, activity, groupBy } = req.query;
  console.log(`Hit /api/data/query/time-use route with params: year=${year}, gender=${gender}, ageMin=${ageMin}, ageMax=${ageMax}, activity=${activity}, groupBy=${groupBy}`);
  try {
    let catalog = mockCatalog; // Default to mockCatalog for demo
    try {
      const catalogData = await redisClient.get('catalog');
      if (catalogData) {
        catalog = JSON.parse(catalogData);
      } else {
        console.warn('No catalog in Redis, using mockCatalog');
      }
    } catch (err) {
      console.error('Error fetching catalog from Redis:', err.message);
      catalog = mockCatalog; // Fallback to mockCatalog
    }
    if (!catalog || !catalog.perfv) {
      const groupByCols = groupBy ? groupBy.split(',') : ['state_per_fv'];
      const rows = generateRandomData(groupByCols, 50);
      return res.json({
        rows,
        rowCount: rows.length,
        warning: 'Catalog or perfv table not found. Returning random data for demo.'
      });
    }
    const filter = {};
    const select = [];
    const groupByCols = groupBy ? groupBy.split(',') : ['state_per_fv'];
    const validColumns = catalog.perfv.map(c => c.column_name);
    if (year) filter.year = parseInt(year);
    if (gender) filter.b4q5_per_fv = gender;
    if (ageMin && ageMax) filter.b4q6_per_fv = { min: parseInt(ageMin), max: parseInt(ageMax) };
    const activityCol = activity || 'b6q6_3pt1_Act1_per_fv';
    select.push(`AVG("${activityCol}") AS avg_time`);
    select.push('state_per_fv');
    const queryParams = {
      tables: ['perfv'],
      select,
      filter,
      groupBy: groupByCols,
      orderBy: ['avg_time DESC'],
      limit: 50
    };
    const queryResult = buildQuerySql(queryParams, catalog);
    if (queryResult.missingColumns) {
      console.log(`Missing columns: ${queryResult.missingColumns.join(', ')}`);
      const rows = generateRandomData(groupByCols, 50);
      return res.json({
        rows,
        rowCount: rows.length,
        warning: `Columns not found: ${queryResult.missingColumns.join(', ')}. Returning random data for demo.`
      });
    }
    const { sql, values } = queryResult;
    const result = await pool.query(sql, values);
    res.json({ rows: result.rows, rowCount: result.rows.length });
  } catch (err) {
    console.error('Error executing time-use query:', err.message);
    const groupByCols = groupBy ? groupBy.split(',') : ['state_per_fv'];
    const rows = generateRandomData(groupByCols, 50);
    return res.json({
      rows,
      rowCount: rows.length,
      warning: `Query failed: ${err.message}. Returning random data for demo.`
    });
  }
});

module.exports = router;