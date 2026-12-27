const knex = require('knex');
const { types } = require('pg');
const knexConfig = require('../../knexfile');

// Return DATE columns as plain 'YYYY-MM-DD' strings (no timezone shifting)
types.setTypeParser(1082, (value) => value);
// Return BIGINT (kobo amounts, counts) as JavaScript numbers instead of strings
types.setTypeParser(20, (value) => Number(value));

const db = knex(knexConfig);

module.exports = db;