const db = require('../db/knex');

/**
 * Writes one row to audit_logs. Auditing must never break the main request,
 * so failures are logged to the console instead of being thrown.
 */
async function log({ actorType, actorId = null, action, entityType = null, entityId = null, ip = null, userAgent = null, metadata = {} }) {
  try {
    await db('audit_logs').insert({
      actor_type: actorType,
      actor_id: actorId,
      action,
      entity_type: entityType,
      entity_id: entityId,
      ip_address: ip,
      user_agent: userAgent,
      metadata,
    });
  } catch (err) {
    console.error('[audit] failed to write log:', err.message);
  }
}

module.exports = { log };