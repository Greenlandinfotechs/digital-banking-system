/**
 * Double-entry ledger. Append-only: rows are never updated or deleted.
 * Each entry posts to exactly one customer account OR one GL account.
 * For every transaction, SUM(debits) = SUM(credits).
 * A customer's statement = their account's entries joined to transactions,
 * so each party only ever sees their own leg of a transfer.
 */
exports.up = async (knex) => {
  await knex.schema.createTable('ledger_entries', (t) => {
    t.bigIncrements('id').primary();
    t.uuid('transaction_id').notNullable().references('id').inTable('transactions').onDelete('RESTRICT');
    t.uuid('account_id').references('id').inTable('accounts').onDelete('RESTRICT');
    t.integer('gl_account_id').references('id').inTable('gl_accounts').onDelete('RESTRICT');
    t.enu('direction', ['DEBIT', 'CREDIT'], { useNative: true, enumName: 'entry_direction' }).notNullable();
    t.bigInteger('amount').notNullable();        // kobo
    t.bigInteger('balance_after').notNullable(); // running balance of the posted account
    t.string('narration', 200);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    t.index(['account_id', 'created_at']);
    t.index(['transaction_id']);
  });

  await knex.raw(`
    ALTER TABLE ledger_entries
      ADD CONSTRAINT ledger_entries_amount_positive CHECK (amount > 0),
      ADD CONSTRAINT ledger_entries_one_target CHECK (num_nonnulls(account_id, gl_account_id) = 1)
  `);

  // Enforce append-only at the database level
  await knex.raw(`
    CREATE OR REPLACE FUNCTION ledger_entries_immutable() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'ledger_entries is append-only';
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER ledger_entries_no_update_delete
      BEFORE UPDATE OR DELETE ON ledger_entries
      FOR EACH ROW EXECUTE FUNCTION ledger_entries_immutable();
  `);
};

exports.down = async (knex) => {
  await knex.raw('DROP TRIGGER IF EXISTS ledger_entries_no_update_delete ON ledger_entries');
  await knex.raw('DROP FUNCTION IF EXISTS ledger_entries_immutable');
  await knex.schema.dropTableIfExists('ledger_entries');
  await knex.raw('DROP TYPE IF EXISTS entry_direction');
};