const { query } = require('./db');

async function handle(request) {
  const rows = await query('select * from items');
  return { status: 200, body: JSON.stringify(rows) };
}

module.exports = { handle };
