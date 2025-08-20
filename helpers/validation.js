const pool = require('../config/db');

const isValidTableName = async (tableName) => {
  try {
    const query = `
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = $1
    `;
    const result = await pool.query(query, [tableName]);
    return result.rows.length > 0;
  } catch (err) {
    console.error(`Error validating table '${tableName}':`, err.message);
    return false;
  }
};

module.exports = { isValidTableName };