/**
 * Audit trail of security and money-relevant actions (logins, KYC, account opening, transfers).
 */
exports.up = async (knex) => {
  await knex.schema.createTable('audit_logs', (t) => {
    t.bigIncrements('id').primary();
    t.enu('actor_type', ['CUSTOMER', 'SYSTEM', 'NIBSS'], { useNative: true, enumName: 'audit_actor_type' }).notNullable();
    t.uuid('actor_id');
    t.string('action', 60).notNullable();   // e.g. CUSTOMER_REGISTERED, KYC_VERIFIED, TRANSFER_INITIATED
    t.string('entity_type', 40);
    t.string('entity_id', 60);
    t.string('ip_address', 45);
    t.string('user_agent', 255);
    t.jsonb('metadata').notNullable().defaultTo('{}');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    t.index(['actor_id', 'created_at']);
    t.index(['action']);
  });
};

exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('audit_logs');
  await knex.raw('DROP TYPE IF EXISTS audit_actor_type');
};