const pool = [];

async function query(sql) {
  pool.push(sql);
  return [];
}

module.exports = { query };
