const pool = require('../config/db');

const getTables = async () => {
  try {
    const query = `
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' 
      AND (table_name IN ('hhfv', 'hhrv', 'perfv', 'perrv') 
           OR table_name LIKE '%_view')
    `;
    const result = await pool.query(query);
    return result.rows.map(row => row.table_name);
  } catch (err) {
    console.error('Error fetching tables:', err.message);
    return [];
  }
};

const buildCatalog = async () => {
  try {
    const tables = await getTables();
    const catalog = {};

    for (const table of tables) {
      const query = `
        SELECT column_name, data_type
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1
        ORDER BY ordinal_position
      `;
      const result = await pool.query(query, [table]);
      catalog[table] = result.rows.map(row => ({
        column_name: row.column_name,
        data_type: row.data_type,
      }));
    }

    return catalog;
  } catch (err) {
    console.error('Error building catalog:', err.message);
    throw err;
  }
};

const buildQuerySql = (params, catalog) => {
  let { tables, select = ['*'], filter = {}, groupBy = [], orderBy = [], limit = 100, where } = params;

  if (tables.length === 0) throw new Error('No tables specified');

  // Convert where array to filter object if provided
  if (where && Array.isArray(where)) {
    filter = {};
    where.forEach(condition => {
      const { column, operator, value } = condition;
      if (operator === '=') {
        filter[column] = value;
      } else if (operator === '>' || operator === '<') {
        filter[column] = filter[column] || {};
        filter[column][operator === '>' ? 'min' : 'max'] = value;
      }
    });
  }

  const allColumns = tables.flatMap(t => catalog[t]?.map(c => c.column_name) || []);
  const validAggregates = ['AVG', 'SUM', 'MIN', 'MAX', 'COUNT'];
  const missingColumns = [];

  // Validate select clauses
  select.forEach(col => {
    const cleanCol = col.split(' AS ')[0].trim();
    if (cleanCol === '*') return;
    const aggregateMatch = cleanCol.match(/^(\w+)\((.*?)\)$/);
    if (aggregateMatch) {
      const [, func, innerCol] = aggregateMatch;
      if (!validAggregates.includes(func.toUpperCase())) {
        throw new Error(`Invalid aggregate function: ${func}`);
      }
      const baseCol = innerCol.replace(/[^\w()+, -/*]/g, '').trim();
      baseCol.split(/[+, -/*]/).forEach(c => {
        if (c.trim() && !allColumns.includes(c.trim()) && !c.match(/^\d+$/)) {
          missingColumns.push(c.trim());
        }
      });
    } else {
      const baseCol = cleanCol.replace(/[^\w()+, -/*]/g, '').trim();
      baseCol.split(/[+, -/*]/).forEach(c => {
        if (c.trim() && !allColumns.includes(c.trim()) && !c.match(/^\d+$/)) {
          missingColumns.push(c.trim());
        }
      });
    }
  });

  // Validate filter columns
  for (const column of Object.keys(filter)) {
    const colName = column.split('.').pop();
    if (!allColumns.includes(colName)) {
      missingColumns.push(colName);
    }
  }

  // Validate groupBy and orderBy columns
  groupBy.forEach(col => {
    const colName = col.split('.').pop();
    if (!allColumns.includes(colName)) {
      missingColumns.push(colName);
    }
  });
  orderBy.forEach(o => {
    const col = o.split(' ')[0].split('.').pop();
    if (!select.some(s => s.includes(col)) && !allColumns.includes(col)) {
      missingColumns.push(col);
    }
  });

  // If missing columns, return them for fallback handling
  if (missingColumns.length > 0) {
    return { missingColumns: [...new Set(missingColumns)] };
  }

  let from = `"${tables[0]}"`;
  const joinKeys = ['FI_hh_fv', 'FI_per_fv', 'FI_per_rv', 'b1q12_hh_fv', 'b1q12_per_fv', 'b1q12_per_rv'];
  if (tables.length > 1) {
    from = `"${tables[0]}"`;
    for (let i = 1; i < tables.length; i++) {
      const commonKey = joinKeys.find(key => allColumns.includes(key) && catalog[tables[i]].some(c => c.column_name === key));
      if (!commonKey) throw new Error(`No common join key found for tables ${tables.join(', ')}`);
      from += ` JOIN "${tables[i]}" ON "${tables[0]}"."${commonKey}" = "${tables[i]}"."${commonKey}"`;
    }
  }

  let whereClause = '';
  const values = [];
  const whereConditions = [];
  let paramIndex = 1;
  for (const [column, val] of Object.entries(filter)) {
    const colName = column.split('.').pop();
    if (typeof val === 'object' && val.min !== undefined && val.max !== undefined) {
      whereConditions.push(`"${colName}" BETWEEN $${paramIndex} AND $${paramIndex + 1}`);
      values.push(val.min, val.max);
      paramIndex += 2;
    } else {
      whereConditions.push(`"${colName}" = $${paramIndex}`);
      values.push(val);
      paramIndex++;
    }
  }
  if (whereConditions.length > 0) {
    whereClause = ` WHERE ${whereConditions.join(' AND ')}`;
  }

  let sql = `SELECT ${select.join(', ')} FROM ${from}`;
  if (whereClause) sql += whereClause;
  if (groupBy.length) {
    sql += ` GROUP BY ${groupBy.map(col => col.includes('.') ? col : `"${col}"`).join(', ')}`;
  }
  if (orderBy.length) {
    sql += ` ORDER BY ${orderBy.join(', ')}`;
  }
  sql += ` LIMIT ${limit}`;

  return { sql, values };
};

module.exports = { getTables, buildCatalog, buildQuerySql };