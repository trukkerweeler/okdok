import { loadHeaderFooter, getSessionUser, getApiUrl } from "./utils.mjs";

loadHeaderFooter();

const apiUrl = await getApiUrl();

let bankAccounts = [];

async function init() {
  await getSessionUser();
  document.getElementById("reconDate").value = todayString();
  document.getElementById("refreshBtn").addEventListener("click", async () => {
    await loadAll();
    showMessage("Refreshed", "success");
  });
  document
    .getElementById("reconForm")
    .addEventListener("submit", submitReconciliation);
  await loadAll();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

function todayString() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

async function loadAll() {
  try {
    const response = await fetch(`${apiUrl}/accounting/bank-accounts`, {
      credentials: "include",
    });
    if (!response.ok) throw new Error("Failed to load bank accounts");

    const data = await response.json();
    bankAccounts = data.accounts;

    renderSummary(data.trust_summary);
    renderAccounts();
    populateReconAccounts();
    await renderHistory();
  } catch (error) {
    console.error("Error loading bank accounts:", error);
    showMessage(error.message, "error");
  }
}

function renderSummary(summary) {
  document.getElementById("trustTotal").textContent = money(
    summary.trust_ledger_total,
  );
  document.getElementById("depositsHeld").textContent = money(
    summary.security_deposits_held,
  );
  const other = document.getElementById("otherTrust");
  other.textContent = money(summary.other_trust_funds);
  other.className = `value ${summary.other_trust_funds < 0 ? "diff-bad" : ""}`;
}

function renderAccounts() {
  const rows = document.getElementById("accountRows");
  if (!bankAccounts.length) {
    rows.innerHTML =
      '<tr><td colspan="6" class="empty-note">No bank accounts found.</td></tr>';
    return;
  }

  rows.innerHTML = bankAccounts
    .map((a) => {
      const recon = a.last_reconciliation;
      return `
        <tr>
          <td>${escapeHtml(a.name)}</td>
          <td>${typeBadge(a.type)}</td>
          <td class="num">${money(a.ledger_balance)}</td>
          <td>${recon ? formatDate(recon.statement_date) : "Never"}</td>
          <td class="num">${recon ? money(recon.statement_balance) : "—"}</td>
          <td class="num">${recon ? differenceCell(recon.difference) : "—"}</td>
        </tr>`;
    })
    .join("");
}

function populateReconAccounts() {
  const select = document.getElementById("reconAccount");
  const selected = select.value;
  select.innerHTML = bankAccounts
    .map((a) => `<option value="${a.id}">${escapeHtml(a.name)}</option>`)
    .join("");
  if (selected) select.value = selected;
}

async function renderHistory() {
  const rows = document.getElementById("historyRows");
  const histories = await Promise.all(
    bankAccounts.map(async (a) => {
      const response = await fetch(
        `${apiUrl}/accounting/bank-accounts/${a.id}/reconciliations`,
        { credentials: "include" },
      );
      const items = response.ok ? await response.json() : [];
      return items.map((item) => ({ ...item, account_name: a.name }));
    }),
  );

  const all = histories
    .flat()
    .sort(
      (a, b) =>
        new Date(b.statement_date) - new Date(a.statement_date) || b.id - a.id,
    )
    .slice(0, 50);

  if (!all.length) {
    rows.innerHTML =
      '<tr><td colspan="6" class="empty-note">No reconciliations saved yet.</td></tr>';
    return;
  }

  rows.innerHTML = all
    .map(
      (r) => `
        <tr>
          <td>${escapeHtml(r.account_name)}</td>
          <td>${formatDate(r.statement_date)}</td>
          <td class="num">${money(r.statement_balance)}</td>
          <td class="num">${money(r.ledger_balance)}</td>
          <td class="num">${differenceCell(r.difference)}</td>
          <td>${escapeHtml(r.notes || "")}</td>
        </tr>`,
    )
    .join("");
}

async function submitReconciliation(e) {
  e.preventDefault();

  const accountId = document.getElementById("reconAccount").value;
  const payload = {
    statement_date: document.getElementById("reconDate").value,
    statement_balance: parseFloat(
      document.getElementById("reconBalance").value,
    ),
    notes: document.getElementById("reconNotes").value.trim(),
  };

  const button = document.getElementById("reconBtn");
  button.disabled = true;

  try {
    const response = await fetch(
      `${apiUrl}/accounting/bank-accounts/${accountId}/reconciliations`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        credentials: "include",
      },
    );
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Failed to save");

    const diff = parseFloat(result.difference);
    showMessage(
      diff === 0
        ? "Reconciled — statement matches the ledger."
        : `Saved — difference of ${money(diff)} needs review.`,
      diff === 0 ? "success" : "error",
    );
    document.getElementById("reconBalance").value = "";
    document.getElementById("reconNotes").value = "";
    await loadAll();
  } catch (error) {
    console.error("Error saving reconciliation:", error);
    showMessage(error.message, "error");
  } finally {
    button.disabled = false;
  }
}

function typeBadge(type) {
  return type === "trust_cash"
    ? '<span class="badge-type badge-trust">Trust</span>'
    : '<span class="badge-type badge-operating">Operating</span>';
}

function differenceCell(value) {
  const diff = parseFloat(value) || 0;
  return `<span class="${diff === 0 ? "diff-ok" : "diff-bad"}">${money(diff)}</span>`;
}

function money(value) {
  const n = parseFloat(value) || 0;
  return `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDate(value) {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function showMessage(text, type = "success") {
  const container = document.getElementById("messageContainer");
  const cls = type === "error" ? "error-message" : "success-message";
  container.innerHTML = `<div class="${cls}">${escapeHtml(text)}</div>`;
  setTimeout(() => (container.innerHTML = ""), 5000);
}

function escapeHtml(text) {
  if (text === null || text === undefined) return "";
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
