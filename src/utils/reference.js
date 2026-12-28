const crypto = require('crypto');

/**
 * The bank's own transaction references, e.g. BLU-AO-20261228-7K3F9Q2M1X
 *   prefix: bank short name, type code: AO (account opening), TRF (transfer), ...
 * Date part makes references sortable and easy to talk about with customers;
 * 10 random base-36 characters make collisions practically impossible.
 */
function generateReference(typeCode, prefix = 'BLU') {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const random = Array.from(crypto.randomBytes(10), (b) => '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'[b % 36]).join('');
  return `${prefix}-${typeCode}-${date}-${random}`;
}

module.exports = { generateReference };