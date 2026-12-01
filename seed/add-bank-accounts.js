/**
 * Migration: Bank accounts and reconciliation
 * - Adds 'asset' to the accounts.type enum and repairs Owner Advance Receivable
 * - Renames the single "Trust Cash Account" to "MACU Savings (Trust)"
 * - Creates the operating bank accounts
 * - Creates the bank_reconciliations table
 * Run with: node --env-file=.env seed/add-bank-accounts.js
 */
const db = require("../repositories/db");

const OPERATING_ACCOUNTS = ["MACU Checking", "CBU Checking", "CashApp"];

async function run() {
  try {
    await db.query(
      `ALTER TABLE accounts MODIFY COLUMN type
       ENUM('trust_cash','operating_cash','asset','income','expense','liability','equity') NOT NULL`,
    );
    console.log("✓ accounts.type enum includes 'asset'");

    const repaired = await db.query(
      "UPDATE accounts SET type = 'asset' WHERE name = 'Owner Advance Receivable' AND type = ''",
    );
    console.log(`✓ Repaired Owner Advance Receivable type (${repaired.affectedRows})`);

    const renamed = await db.query(
      `UPDATE accounts SET name = 'MACU Savings (Trust)', updated_at = NOW()
       WHERE name = 'Trust Cash Account'`,
    );
    console.log(`✓ Renamed Trust Cash Account (${renamed.affectedRows})`);

    for (const name of OPERATING_ACCOUNTS) {
      const existing = await db.query("SELECT id FROM accounts WHERE name = ?", [
        name,
      ]);
      if (existing.length > 0) {
        console.log(`⊘ ${name} already exists`);
        continue;
      }
      await db.query(
        `INSERT INTO accounts (owner_id, property_id, type, name, created_at, updated_at)
         VALUES (NULL, NULL, 'operating_cash', ?, NOW(), NOW())`,
        [name],
      );
      console.log(`✓ Created ${name} (operating_cash)`);
    }

    await db.query(
      `CREATE TABLE IF NOT EXISTS bank_reconciliations (
         id INT AUTO_INCREMENT PRIMARY KEY,
         account_id INT NOT NULL,
         statement_date DATE NOT NULL,
         statement_balance DECIMAL(12,2) NOT NULL,
         ledger_balance DECIMAL(12,2) NOT NULL,
         difference DECIMAL(12,2) NOT NULL,
         notes VARCHAR(500) NULL,
         created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
         INDEX idx_bank_recon_account (account_id, statement_date),
         FOREIGN KEY (account_id) REFERENCES accounts(id)
       )`,
    );
    console.log("✓ bank_reconciliations table ready");

    process.exit(0);
  } catch (error) {
    console.error("Migration failed:", error.message);
    process.exit(1);
  }
}

run();
