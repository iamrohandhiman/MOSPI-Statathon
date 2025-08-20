const express = require('express');
const { isValidTableName } = require('../helpers/validation');
const { getTables, buildCatalog } = require('../helpers/tables');
const pool = require('../config/db');
const redisClient = require('../config/redis');

const router = express.Router();

router.get('/', async (req, res) => {
  console.log('Hit /api/tables route');
  try {
    const tables = await getTables();
    if (tables.length === 0) {
      return res.status(200).json({ tables: {}, message: 'No tables found' });
    }
    const tablesInfo = {};
    for (const table of tables) {
      const query = `
        SELECT column_name, data_type
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1
        ORDER BY ordinal_position
      `;
      const result = await pool.query(query, [table]);
      tablesInfo[table] = result.rows.map(row => ({
        column_name: row.column_name,
        data_type: row.data_type,
      }));
    }
    res.json({ tables: tablesInfo });
  } catch (err) {
    console.error('Error fetching tables info:', err.message);
    res.status(500).json({ error: 'Failed to fetch tables info', details: err.message });
  }
});

router.get('/:table', async (req, res) => {
  const table = req.params.table;
  console.log(`Hit /api/tables/:table route with table: ${table}`);
  try {
    if (!(await isValidTableName(table))) {
      return res.status(404).json({ error: `Table or view '${table}' not found` });
    }
    const query = `SELECT * FROM "${table}" LIMIT 100`;
    const result = await pool.query(query);
    res.json({ rows: result.rows, rowCount: result.rows.length });
  } catch (err) {
    console.error(`Error querying table/view '${table}':`, err.message);
    res.status(500).json({ error: 'Query failed', details: err.message });
  }
});

router.get('/:table/info', async (req, res) => {
  const table = req.params.table;
  console.log(`Hit /api/tables/:table/info route with table: ${table}`);
  try {
    if (!(await isValidTableName(table))) {
      return res.status(404).json({ error: `Table or view '${table}' not found` });
    }
    const query = `
      SELECT column_name, data_type, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1
      ORDER BY ordinal_position
    `;
    const result = await pool.query(query, [table]);
    res.json({ columns: result.rows });
  } catch (err) {
    console.error(`Error fetching info for table/view '${table}':`, err.message);
    res.status(500).json({ error: 'Failed to get table/view info', details: err.message });
  }
});

router.post('/:table/aggregate', async (req, res) => {
  const table = req.params.table;
  const { column_name, aggregation, source_columns } = req.body;
  console.log(`Hit /api/tables/:table/aggregate route with table: ${table}, column: ${column_name}`);
  try {
    if (!(await isValidTableName(table))) {
      return res.status(404).json({ error: `Table '${table}' not found` });
    }
    const validAggregations = ['SUM', 'AVG', 'MIN', 'MAX', 'COUNT'];
    if (!validAggregations.includes(aggregation.toUpperCase())) {
      return res.status(400).json({ error: `Invalid aggregation type. Use one of: ${validAggregations.join(', ')}` });
    }
    const placeholders = source_columns.map((_, index) => `$${index + 2}`).join(',');
    const columnQuery = `
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 AND column_name IN (${placeholders})
    `;
    const columnResult = await pool.query(columnQuery, [table, ...source_columns]);
    const validColumns = columnResult.rows.map(row => row.column_name);
    if (validColumns.length !== source_columns.length) {
      const invalidColumns = source_columns.filter(col => !validColumns.includes(col));
      return res.status(400).json({ error: `Invalid columns: ${invalidColumns.join(', ')}` });
    }
    const viewName = `${table}_${column_name}_view`;
    const sourceColumnsEscaped = source_columns.map(col => `"${col}"`).join(' + ');
    const aggregateExpression = `${aggregation.toUpperCase()}(${sourceColumnsEscaped}) AS "${column_name}"`;
    const query = `
      CREATE OR REPLACE VIEW "${viewName}" AS
      SELECT *, ${aggregateExpression}
      FROM "${table}"
    `;
    await pool.query(query);
    const catalog = await buildCatalog();
    await redisClient.set('catalog', JSON.stringify(catalog));
    console.log(`Catalog updated after creating view '${viewName}'`);
    res.json({ message: `Aggregate column '${column_name}' created in view '${viewName}'` });
  } catch (err) {
    console.error(`Error creating aggregate column for table '${table}':`, err.message);
    res.status(500).json({ error: 'Failed to create aggregate column', details: err.message });
  }
});

router.get('/:table/count', async (req, res) => {
  const table = req.params.table;
  const { year } = req.query;
  console.log(`Hit /api/tables/:table/count route with table: ${table}${year ? `, year: ${year}` : ''}`);
  try {
    if (!(await isValidTableName(table))) {
      return res.status(404).json({ error: `Table or view '${table}' not found` });
    }
    let query = `SELECT COUNT(*) FROM "${table}"`;
    const values = [];
    if (year) {
      query += ` WHERE year = $1`;
      values.push(parseInt(year, 10));
    }
    const result = await pool.query(query, values);
    res.json({ count: parseInt(result.rows[0].count, 10) });
  } catch (err) {
    console.error(`Error counting rows in table/view '${table}':`, err.message);
    res.status(500).json({ error: 'Count failed', details: err.message });
  }
});

router.post('/:table/computed-column', async (req, res) => {
  const table = req.params.table;
  const { column_name, expression } = req.body;
  const { returnData } = req.query;
  console.log(`Hit /api/tables/:table/computed-column route with table: ${table}, column: ${column_name}, expression: ${expression}, returnData: ${returnData}`);
  try {
    if (!(await isValidTableName(table))) {
      return res.status(404).json({ error: `Table '${table}' not found` });
    }
    if (!expression) return res.status(400).json({ error: 'Expression required' });
    const catalog = await buildCatalog();
    const validColumns = catalog[table].map(c => c.column_name);
    console.log(`Valid columns for ${table}:`, validColumns);
    const usedColumns = expression.match(/[a-zA-Z_][a-zA-Z0-9_]*(?:_per_fv|_hh_fv|_per_rv|_hh_rv)/g) || [];
    console.log(`Extracted columns from expression:`, usedColumns);
    const invalidColumns = usedColumns.filter(c => !validColumns.includes(c));
    if (invalidColumns.length > 0) {
      return res.status(400).json({ error: `Invalid columns in expression: ${invalidColumns.join(', ')}` });
    }
    const textColumns = catalog[table]
      .filter(c => c.data_type === 'text' && usedColumns.includes(c.column_name))
      .map(c => c.column_name);
    let modifiedExpression = expression;
    textColumns.forEach(col => {
      if (expression.includes(`${col} >=`) || expression.includes(`${col} <=`) || expression.includes(`${col} >`) || expression.includes(`${col} <`)) {
        modifiedExpression = modifiedExpression.replace(new RegExp(`\\b${col}\\b`, 'g'), `"${col}"::INTEGER`);
      }
    });
    const viewName = `${table}_${column_name}_view`;
    const query = `
      CREATE OR REPLACE VIEW "${viewName}" AS
      SELECT *, ${modifiedExpression} AS "${column_name}"
      FROM "${table}"
    `;
    await pool.query(query);
    await redisClient.set('catalog', JSON.stringify(await buildCatalog()));
    console.log(`Catalog updated after creating view '${viewName}'`);
    if (returnData === 'true') {
      const dataQuery = `SELECT * FROM "${viewName}" LIMIT 100`;
      const dataResult = await pool.query(dataQuery);
      res.json({
        message: `Computed column '${column_name}' created in view '${viewName}'`,
        viewName,
        rows: dataResult.rows,
        rowCount: dataResult.rows.length
      });
    } else {
      res.json({ message: `Computed column '${column_name}' created in view '${viewName}'`, viewName });
    }
  } catch (err) {
    console.error(`Error creating computed column for table '${table}':`, err.message);
    res.status(500).json({ error: 'Failed to create computed column', details: err.message });
  }
});

module.exports = router;