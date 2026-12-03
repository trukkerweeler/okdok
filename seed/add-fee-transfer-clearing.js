/**
 * Migration: Fee Transfer Clearing account
 * Intermediate account used to move earned management fees from trust to an
 * operating account (direct trust <-> operating entries are blocked).
 * Run with: node --env-file=.env seed/add-fee-transfer-clearing.js
 */
const db = require("../repositories/db");

async function run() {
  try {
    const existing = await db.query(
      "SELECT id FROM accounts WHERE name = 'Fee Transfer Clearing'",
    );
    if (existing.length > 0) {
      console.log(`⊘ Fee Transfer Clearing already exists (id=${existing[0].id})`);
    } else {
      await db.query(
        `INSERT INTO accounts (owner_id, property_id, type, name, created_at, updated_at)
         VALUES (NULL, NULL, 'asset', 'Fee Transfer Clearing', NOW(), NOW())`,
      );
      console.log("✓ Created account: Fee Transfer Clearing (asset)");
    }
    process.exit(0);
  } catch (error) {
    console.error("Migration failed:", error.message);
    process.exit(1);
  }
}

run();
