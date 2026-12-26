/**
 * General ledger (internal) accounts owned by the bank itself.
 * Every customer posting has a matching GL posting, so debits always equal credits.
 */
exports.up = async (knex) => {
  await knex.schema.createTable('gl_accounts', (t) => {
    t.increments('id').primary();
    t.string('code', 40).notNullable().unique();
    t.string('name', 100).notNullable();
    t.enu('type', ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'], { useNative: true, enumName: 'gl_account_type' })
      .notNullable();
    t.bigInteger('balance').notNullable().defaultTo(0); // kobo; GL balances may go negative
    t.string('description', 255);
    t.timestamps(true, true);
  });

  await knex('gl_accounts').insert([
    { code: 'NIBSS_SETTLEMENT', name: 'NIBSS Settlement Account', type: 'ASSET',
      description: 'Bank position with NIBSS for interbank transfers in and out' },
    { code: 'TRANSFER_SUSPENSE', name: 'Transfer Suspense Account', type: 'LIABILITY',
      description: 'Holds outward transfers while awaiting NIBSS confirmation' },
    { code: 'OPENING_BONUS_EXPENSE', name: 'Account Opening Bonus Expense', type: 'EXPENSE',
      description: 'Funds the N15,000 credited to every new account' },
  ]);
};

exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('gl_accounts');
  await knex.raw('DROP TYPE IF EXISTS gl_account_type');
};