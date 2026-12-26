/**
 * Customer deposit accounts.
 * - customer_id is UNIQUE: the database itself enforces "maximum of one account per customer".
 * - Money is stored in kobo (BIGINT). N15,000.00 = 1500000. Never floats.
 * - ledger_balance / available_balance are a cached projection of ledger_entries,
 *   updated in the same DB transaction as the entries, and locked with SELECT ... FOR UPDATE.
 */
exports.up = async (knex) => {
  await knex.schema.createTable('accounts', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('customer_id').notNullable().unique()
      .references('id').inTable('customers').onDelete('RESTRICT');
    t.string('account_number', 10).notNullable().unique(); // NUBAN: bank code prefix + serial
    t.string('account_name', 200).notNullable();
    t.string('bank_code', 6).notNullable();
    t.string('product_code', 10).notNullable().defaultTo('SAV001');
    t.string('currency', 3).notNullable().defaultTo('NGN');
    t.enu('status', ['ACTIVE', 'FROZEN', 'CLOSED'], { useNative: true, enumName: 'account_status' })
      .notNullable().defaultTo('ACTIVE');
    t.bigInteger('ledger_balance').notNullable().defaultTo(0);
    t.bigInteger('available_balance').notNullable().defaultTo(0);
    t.timestamps(true, true);
  });

  await knex.raw(`
    ALTER TABLE accounts
      ADD CONSTRAINT accounts_account_number_format CHECK (account_number ~ '^[0-9]{10}$'),
      ADD CONSTRAINT accounts_ledger_balance_non_negative CHECK (ledger_balance >= 0),
      ADD CONSTRAINT accounts_available_balance_non_negative CHECK (available_balance >= 0),
      ADD CONSTRAINT accounts_available_lte_ledger CHECK (available_balance <= ledger_balance)
  `);
};

exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('accounts');
  await knex.raw('DROP TYPE IF EXISTS account_status');
};