import { loadHeaderFooter, getSessionUser } from "./utils.mjs";

async function initializeCommunicationHistory() {
  loadHeaderFooter();

  try {
    await getSessionUser();

    const tenantId = new URLSearchParams(window.location.search).get(
      "tenant_id",
    );
    if (!tenantId || !/^\d+$/.test(tenantId)) {
      throw new Error("A valid tenant is required to view communication history.");
    }

    const [tenantResponse, communicationResponse] = await Promise.all([
      fetch(`/accounting/tenants/${tenantId}`),
      fetch(`/accounting/tenants/${tenantId}/communication-log`),
    ]);

    if (tenantResponse.status === 404) {
      throw new Error("Tenant not found.");
    }
    if (!tenantResponse.ok) {
      throw new Error("Unable to load tenant details.");
    }
    if (!communicationResponse.ok) {
      throw new Error("Unable to load communication history.");
    }

    const [tenant, entries] = await Promise.all([
      tenantResponse.json(),
      communicationResponse.json(),
    ]);

    document.getElementById("pageTitle").textContent =
      `${tenant.name} - Communication History`;
    document.getElementById("tenantDetails").textContent = [
      tenant.email,
      tenant.phone,
    ]
      .filter(Boolean)
      .join(" | ");

    renderCommunicationHistory(entries);
  } catch (error) {
    console.error("Error initializing communication history:", error);
    document.getElementById("communicationError").textContent = error.message;
    document.getElementById("communicationError").style.display = "block";
    document.getElementById("tenantDetails").textContent = "";
    document.getElementById("communicationHistoryBody").innerHTML = "";
  }
}

function renderCommunicationHistory(entries) {
  const tbody = document.getElementById("communicationHistoryBody");
  if (entries.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="5" class="text-center text-muted py-4">No communication entries yet.</td></tr>';
    return;
  }

  entries.sort(
    (first, second) =>
      new Date(second.communication_date).getTime() -
        new Date(first.communication_date).getTime() ||
      Number(second.id) - Number(first.id),
  );

  tbody.innerHTML = entries
    .map(
      (entry) => `
        <tr>
          <td>${formatDateTime(entry.communication_date)}</td>
          <td>${escapeHtml(formatLabel(entry.method))}</td>
          <td>
            <strong>${escapeHtml(entry.subject)}</strong>
            ${
              entry.notes
                ? `<br><small class="text-muted">${escapeHtml(entry.notes)}</small>`
                : ""
            }
          </td>
          <td>${escapeHtml(formatLabel(entry.outcome))}</td>
          <td>${formatDate(entry.next_follow_up_date)}</td>
        </tr>
      `,
    )
    .join("");
}

function escapeHtml(value) {
  const element = document.createElement("div");
  element.textContent = value == null ? "" : String(value);
  return element.innerHTML;
}

function formatLabel(value) {
  return String(value || "")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatDateTime(value) {
  return value ? new Date(value).toLocaleString() : "—";
}

function formatDate(value) {
  return value
    ? new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString()
    : "—";
}

document.addEventListener("DOMContentLoaded", initializeCommunicationHistory);
