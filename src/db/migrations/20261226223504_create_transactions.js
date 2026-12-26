/**
 * One row per business event (account opening bonus, transfer, inward credit, reversal).
 * The money movement itself lives in ledger_entries.
 */
exports.up = async (knex) => {
  await knex.schema.createTable('transactions', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.string('reference', 40).notNullable().unique(); // our own reference
    t.uuid('initiated_by').references('id').inTable('customers').onDelete('RESTRICT'); // null for system/inward
    t.string('idempotency_key', 100);
    t.enu('type', ['ACCOUNT_OPENING', 'INTRA_TRANSFER', 'INTER_TRANSFER_OUT', 'INTER_TRANSFER_IN', 'REVERSAL'],
      { useNative: true, enumName: 'transaction_type' }).notNullable();
    t.enu('status', ['PENDING', 'SUCCESS', 'FAILED', 'REVERSED'], { useNative: true, enumName: 'transaction_status' })
      .notNullable().defaultTo('PENDING');
    t.bigInteger('amount').notNullable(); // kobo
    t.string('currency', 3).notNullable().defaultTo('NGN');

    t.string('source_account', 10);
    t.string('source_account_name', 200);
    t.string('source_bank_code', 6);
    t.string('destination_account', 10);
    t.string('destination_account_name', 200);
    t.string('destination_bank_code', 6);
    t.string('narration', 200);

    t.string('nibss_transaction_id', 50).unique(); // e.g. TX1776340463722
    t.string('nibss_status', 20);
    t.string('failure_reason', 255);
    t.uuid('reversal_of').references('id').inTable('transactions');
    t.jsonb('metadata').notNullable().defaultTo('{}'); // raw NIBSS responses for audit

    t.timestamp('completed_at', { useTz: true });
    t.timestamps(true, true);

    t.unique(['initiated_by', 'idempotency_key']);
    t.index(['status', 'created_at']);
  });

  await knex.raw('ALTER TABLE transactions ADD CONSTRAINT transactions_amount_positive CHECK (amount > 0)');
};

exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('transactions');
  await knex.raw('DROP TYPE IF EXISTS transaction_status');
  await knex.raw('DROP TYPE IF EXISTS transaction_type');
};