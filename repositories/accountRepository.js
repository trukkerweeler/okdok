/**
 * Account Repository
 * Handles all account-related database operations
 */
const db = require("./db");

const accountRepository = {
  /**
   * Get all accounts
   */
  getAll: async () => {
    const sql = "SELECT * FROM accounts ORDER BY created_at DESC";
    return db.query(sql);
  },

  /**
   * Get accounts by owner
   */
  getByOwnerId: async (owner_id) => {
    const sql =
      "SELECT * FROM accounts WHERE owner_id = ? ORDER BY created_at DESC";
    return db.query(sql, [owner_id]);
  },

  /**
   * Get accounts by property
   */
  getByPropertyId: async (property_id) => {
    const sql =
      "SELECT * FROM accounts WHERE property_id = ? ORDER BY created_at DESC";
    return db.query(sql, [property_id]);
  },

  /**
   * Get accounts by type
   */
  getByType: async (type) => {
    const sql =
      "SELECT * FROM accounts WHERE type = ? ORDER BY created_at DESC";
    return db.query(sql, [type]);
  },

  /**
   * Get account by ID
   */
  getById: async (id) => {
    const sql = "SELECT * FROM accounts WHERE id = ?";
    const results = await db.query(sql, [id]);
    return results[0] || null;
  },

  /**
   * Get the default trust account used by automated postings
   * (the oldest trust_cash account)
   */
  getDefaultTrust: async () => {
    const sql =
      "SELECT * FROM accounts WHERE type = 'trust_cash' ORDER BY id ASC LIMIT 1";
    const results = await db.query(sql);
    return results[0] || null;
  },

  /**
   * Get all bank (cash) accounts with ledger balance and latest reconciliation
   */
  getBankAccountsWithBalances: async () => {
    const sql = `
      SELECT a.id, a.name, a.type,
        COALESCE((SELECT SUM(amount) FROM ledger_entries WHERE debit_account_id = a.id), 0)
          - COALESCE((SELECT SUM(amount) FROM ledger_entries WHERE credit_account_id = a.id), 0)
          AS ledger_balance,
        r.id AS last_recon_id,
        r.statement_date AS last_statement_date,
        r.statement_balance AS last_statement_balance,
        r.ledger_balance AS last_recon_ledger_balance,
        r.difference AS last_difference
      FROM accounts a
      LEFT JOIN bank_reconciliations r ON r.id = (
        SELECT id FROM bank_reconciliations
        WHERE account_id = a.id
        ORDER BY statement_date DESC, id DESC LIMIT 1
      )
      WHERE a.type IN ('trust_cash', 'operating_cash')
      ORDER BY a.type = 'trust_cash' DESC, a.name ASC`;
    return db.query(sql);
  },

  /**
   * Get the balance of an account as of a date (inclusive), debit-positive
   */
  getDebitBalanceAsOf: async (account_id, asOfDate) => {
    const sql = `
      SELECT
        COALESCE(SUM(CASE WHEN debit_account_id = ? THEN amount ELSE 0 END), 0)
        - COALESCE(SUM(CASE WHEN credit_account_id = ? THEN amount ELSE 0 END), 0)
        AS balance
      FROM ledger_entries
      WHERE (debit_account_id = ? OR credit_account_id = ?) AND date <= ?`;
    const results = await db.query(sql, [
      account_id,
      account_id,
      account_id,
      account_id,
      asOfDate,
    ]);
    return parseFloat(results[0].balance) || 0;
  },

  /**
   * Get the credit-positive balance of an account (liabilities)
   */
  getCreditBalanceByName: async (name) => {
    const sql = `
      SELECT
        COALESCE(SUM(CASE WHEN l.credit_account_id = a.id THEN l.amount ELSE 0 END), 0)
        - COALESCE(SUM(CASE WHEN l.debit_account_id = a.id THEN l.amount ELSE 0 END), 0)
        AS balance
      FROM accounts a
      LEFT JOIN ledger_entries l
        ON l.credit_account_id = a.id OR l.debit_account_id = a.id
      WHERE a.name = ?`;
    const results = await db.query(sql, [name]);
    return parseFloat(results[0]?.balance) || 0;
  },

  /**
   * Management fees earned vs. swept out of trust through the clearing account.
   * earned = net credits to Management Fee Income; swept = debits to the
   * clearing account that were funded from a trust account.
   */
  getFeeSweepTotals: async () => {
    const sql = `
      SELECT
        (SELECT COALESCE(SUM(CASE WHEN l.credit_account_id = a.id THEN l.amount ELSE -l.amount END), 0)
           FROM accounts a JOIN ledger_entries l
             ON l.credit_account_id = a.id OR l.debit_account_id = a.id
          WHERE a.name = 'Management Fee Income') AS earned,
        (SELECT COALESCE(SUM(l.amount), 0)
           FROM accounts c
           JOIN ledger_entries l ON l.debit_account_id = c.id
           JOIN accounts t ON t.id = l.credit_account_id AND t.type = 'trust_cash'
          WHERE c.name = 'Fee Transfer Clearing') AS swept,
        (SELECT COALESCE(SUM(CASE WHEN l.debit_account_id = c.id THEN l.amount ELSE -l.amount END), 0)
           FROM accounts c JOIN ledger_entries l
             ON l.credit_account_id = c.id OR l.debit_account_id = c.id
          WHERE c.name = 'Fee Transfer Clearing') AS in_transit`;
    const results = await db.query(sql);
    return {
      earned: parseFloat(results[0].earned) || 0,
      swept: parseFloat(results[0].swept) || 0,
      in_transit: parseFloat(results[0].in_transit) || 0,
    };
  },

  /**
   * Save a bank reconciliation
   */
  createReconciliation: async ({
    account_id,
    statement_date,
    statement_balance,
    ledger_balance,
    notes = null,
  }) => {
    const difference =
      Math.round((statement_balance - ledger_balance) * 100) / 100;
    const sql = `INSERT INTO bank_reconciliations
      (account_id, statement_date, statement_balance, ledger_balance, difference, notes)
      VALUES (?, ?, ?, ?, ?, ?)`;
    const results = await db.query(sql, [
      account_id,
      statement_date,
      statement_balance,
      ledger_balance,
      difference,
      notes,
    ]);
    return {
      id: results.insertId,
      account_id,
      statement_date,
      statement_balance,
      ledger_balance,
      difference,
      notes,
    };
  },

  /**
   * Get reconciliation history for a bank account
   */
  getReconciliations: async (account_id) => {
    const sql = `SELECT * FROM bank_reconciliations
      WHERE account_id = ? ORDER BY statement_date DESC, id DESC LIMIT 50`;
    return db.query(sql, [account_id]);
  },

  /**
   * Get account by name
   */
  getByName: async (name) => {
    const sql = "SELECT * FROM accounts WHERE name = ?";
    const results = await db.query(sql, [name]);
    return results[0] || null;
  },

  /**
   * Create a new account
   */
  create: async ({ owner_id = null, property_id = null, type, name }) => {
    const sql = `INSERT INTO accounts (owner_id, property_id, type, name, created_at, updated_at) 
                 VALUES (?, ?, ?, ?, NOW(), NOW())`;
    const results = await db.query(sql, [owner_id, property_id, type, name]);
    return { id: results.insertId, owner_id, property_id, type, name };
  },

  /**
   * Update account
   */
  update: async (id, { name, type }) => {
    const sql = `UPDATE accounts SET name = ?, type = ?, updated_at = NOW() 
                 WHERE id = ?`;
    await db.query(sql, [name, type, id]);
    return accountRepository.getById(id);
  },

  /**
   * Delete account
   */
  delete: async (id) => {
    const sql = "DELETE FROM accounts WHERE id = ?";
    return db.query(sql, [id]);
  },
};

module.exports = accountRepository;
