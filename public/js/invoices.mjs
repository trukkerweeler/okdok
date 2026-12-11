import { loadHeaderFooter, getSessionUser, getApiUrl } from "./utils.mjs";

// Initialize header/footer
loadHeaderFooter();

// Configuration
const apiUrl = await getApiUrl();
const invoicesUrl = `${apiUrl}/accounting/invoices`;
const ownersUrl = `${apiUrl}/accounting/owners`;
const propertiesUrl = `${apiUrl}/accounting/properties`;
const tenantsUrl = `${apiUrl}/accounting/tenants`;
const leasesUrl = `${apiUrl}/accounting/leases`;
const propertyNotesUrl = `${apiUrl}/accounting/property-notes`;

let user;
let owners = [];
let properties = [];
let tenants = [];
let leases = [];
let invoices = [];
let leaseTenantMap = new Map(); // lease_id -> [{id, name, is_primary}]
let isSavingInvoice = false;

// Initialize handler function
async function initializeInvoices() {
  console.debug("[invoices.mjs] Initializing");
  user = await getSessionUser();
  setupEventListeners();
  await loadReferenceData();
  await loadInvoicesData();
  setDefaultDate();
}

// Run initialization when DOM is ready
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initializeInvoices);
} else {
  initializeInvoices();
}

function setupEventListeners() {
  // Add Invoice button
  const addInvoiceBtn = document.getElementById("addInvoiceBtn");
  if (addInvoiceBtn) {
    addInvoiceBtn.addEventListener("click", openAddInvoiceDialog);
  }

  // Close button for add invoice dialog
  const closeAddBtn = document.getElementById("closeAddInvoiceBtn");
  if (closeAddBtn) {
    closeAddBtn.addEventListener("click", () => {
      document.getElementById("addInvoiceDialog").close();
    });
  }

  // Save invoice form
  const addInvoiceForm = document.getElementById("addInvoiceForm");
  if (addInvoiceForm) {
    addInvoiceForm.addEventListener("submit", saveInvoice);
  }

  const invoiceDateInput = document.getElementById("invoiceDate");
  if (invoiceDateInput) {
    invoiceDateInput.addEventListener("change", () =>
      updateWeekFromDate(invoiceDateInput.value),
    );
  }

  const invoiceWeekInput = document.getElementById("invoiceWeek");
  if (invoiceWeekInput) {
    invoiceWeekInput.addEventListener("change", () =>
      updateDateFromWeek(invoiceWeekInput.value),
    );
  }

  // Close dialog on outside click
  const addInvoiceDialog = document.getElementById("addInvoiceDialog");
  if (addInvoiceDialog) {
    addInvoiceDialog.addEventListener("click", (e) => {
      if (e.target === addInvoiceDialog) {
        addInvoiceDialog.close();
      }
    });
  }

  // Lease dropdown change - update property and tenants
  const leaseSelect = document.getElementById("invoiceLease");
  if (leaseSelect) {
    leaseSelect.addEventListener("change", updateFieldsForLease);
  }

  // Owner dropdown change - update properties
  const ownerSelect = document.getElementById("invoiceOwner");
  if (ownerSelect) {
    ownerSelect.addEventListener("change", updatePropertiesForOwner);
  }

  // Add Line Item button
  const addLineItemBtn = document.getElementById("addLineItemBtn");
  if (addLineItemBtn) {
    addLineItemBtn.addEventListener("click", () => addLineItem());
  }

  // Print dialog
  const closePrintDialog = document.getElementById("closePrintDialog");
  if (closePrintDialog) {
    closePrintDialog.addEventListener("click", () => {
      document.getElementById("printInvoiceDialog").close();
    });
  }

  const closeAfterPrintBtn = document.getElementById("closeAfterPrintBtn");
  if (closeAfterPrintBtn) {
    closeAfterPrintBtn.addEventListener("click", () => {
      document.getElementById("printInvoiceDialog").close();
    });
  }

  const printBtn = document.getElementById("printBtn");
  if (printBtn) {
    printBtn.addEventListener("click", printInvoice);
  }

  const printInvoiceDialog = document.getElementById("printInvoiceDialog");
  if (printInvoiceDialog) {
    printInvoiceDialog.addEventListener("click", (e) => {
      if (e.target === printInvoiceDialog) {
        printInvoiceDialog.close();
      }
    });
  }

  const clearDefaultNote = document.getElementById("clearDefaultNote");
  if (clearDefaultNote) {
    clearDefaultNote.addEventListener("click", () => {
      document.getElementById("invoiceNotes").value = "";
      document.getElementById("defaultNoteAlert").classList.add("d-none");
    });
  }

  ["invoiceTenantFilter", "invoiceLeaseFilter", "invoiceStatusFilter"].forEach(
    (id) => document.getElementById(id)?.addEventListener("change", displayInvoices),
  );
}

async function loadReferenceData() {
  try {
    // Load owners
    const ownersResponse = await fetch(ownersUrl, {
      credentials: "include",
    });
    if (ownersResponse.ok) {
      owners = await ownersResponse.json();
      populateOwnerDropdown();
    }

    // Load properties
    const propertiesResponse = await fetch(propertiesUrl, {
      credentials: "include",
    });
    if (propertiesResponse.ok) {
      properties = await propertiesResponse.json();
    }

    // Load tenants
    const tenantsResponse = await fetch(tenantsUrl, {
      credentials: "include",
    });
    if (tenantsResponse.ok) {
      tenants = await tenantsResponse.json();
    }

    // Load leases and their tenant associations in parallel
    const [leasesResponse, tenantAssocResponse] = await Promise.all([
      fetch(leasesUrl, { credentials: "include" }),
      fetch(`${leasesUrl}/tenant-associations`, { credentials: "include" }),
    ]);
    if (leasesResponse.ok) {
      leases = await leasesResponse.json();
      populateLeaseDropdown();
    }
    if (tenantAssocResponse.ok) {
      const rows = await tenantAssocResponse.json();
      leaseTenantMap = new Map();
      rows.forEach((row) => {
        if (!leaseTenantMap.has(row.lease_id))
          leaseTenantMap.set(row.lease_id, []);
        leaseTenantMap
          .get(row.lease_id)
          .push({ id: row.id, name: row.name, is_primary: row.is_primary });
      });
    }
    populateInvoiceFilters();
  } catch (error) {
    console.error("Error loading reference data:", error);
  }
}

function populateInvoiceFilters() {
  const tenantFilter = document.getElementById("invoiceTenantFilter");
  if (tenantFilter) {
    tenantFilter.innerHTML = '<option value="">All tenants</option>';
    tenants
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach((tenant) => {
        const option = document.createElement("option");
        option.value = tenant.id;
        option.textContent = tenant.name;
        tenantFilter.appendChild(option);
      });
  }

  const leaseFilter = document.getElementById("invoiceLeaseFilter");
  if (leaseFilter) {
    leaseFilter.innerHTML = '<option value="">All leases</option>';
    leases.forEach((lease) => {
      const property = properties.find((item) => item.id === lease.property_id);
      const option = document.createElement("option");
      option.value = lease.id;
      option.textContent = `${lease.lease_number} - ${property?.address || "Unknown"}`;
      leaseFilter.appendChild(option);
    });
  }
}

function populateOwnerDropdown() {
  const select = document.getElementById("invoiceOwner");
  if (!select) return;

  select.innerHTML = '<option value="">Select an owner...</option>';
  owners.forEach((owner) => {
    const option = document.createElement("option");
    option.value = owner.id;
    option.textContent = owner.name;
    select.appendChild(option);
  });
}

function populateLeaseDropdown() {
  const select = document.getElementById("invoiceLease");
  if (!select) return;

  select.innerHTML = '<option value="">Select a lease...</option>';
  leases.forEach((lease) => {
    const property = properties.find((p) => p.id === lease.property_id);
    const propertyAddress = property ? property.address : "Unknown";
    const option = document.createElement("option");
    option.value = lease.id;
    option.textContent = `${lease.lease_number} - ${propertyAddress}`;
    option.dataset.leaseId = lease.id;
    select.appendChild(option);
  });
}

async function updateFieldsForLease() {
  const leaseSelect = document.getElementById("invoiceLease");
  const ownerSelect = document.getElementById("invoiceOwner");
  const propertySelect = document.getElementById("invoiceProperty");
  const tenantSelect = document.getElementById("invoiceTenant"); // optional element

  if (!leaseSelect || !ownerSelect || !propertySelect) return;

  const leaseId = leaseSelect.value;

  if (!leaseId) {
    // Clear all fields if no lease selected
    ownerSelect.value = "";
    propertySelect.innerHTML =
      '<option value="">Select a property (optional)...</option>';
    if (tenantSelect)
      tenantSelect.innerHTML =
        '<option value="">Select a tenant (optional)...</option>';
    clearDefaultNoteUI();
    return;
  }

  // Find the selected lease
  const selectedLease = leases.find((l) => l.id == leaseId);
  if (!selectedLease) return;

  // Get property details
  const property = properties.find((p) => p.id === selectedLease.property_id);
  if (property) {
    ownerSelect.value = property.owner_id;

    // Update property dropdown
    updatePropertiesForOwner();

    // Set selected property
    propertySelect.value = selectedLease.property_id;

    // Populate tenants from the pre-loaded cache — no extra API call
    if (tenantSelect) {
      const cachedTenants = leaseTenantMap.get(parseInt(leaseId)) || [];
      if (cachedTenants.length > 0) {
        tenantSelect.innerHTML = "";
        cachedTenants.forEach((tenant) => {
          const option = document.createElement("option");
          option.value = tenant.id;
          option.textContent =
            tenant.name + (tenant.is_primary ? " (Primary)" : "");
          tenantSelect.appendChild(option);
        });
        const primary = cachedTenants.find((t) => t.is_primary);
        if (primary) tenantSelect.value = primary.id;
      }
    }

    // Load default note for this property
    await loadDefaultNoteForProperty(selectedLease.property_id);
  }
}

function clearDefaultNoteUI() {
  const alert = document.getElementById("defaultNoteAlert");
  if (alert) alert.classList.add("d-none");
}

async function loadDefaultNoteForProperty(property_id) {
  clearDefaultNoteUI();
  try {
    const res = await fetch(
      `${propertyNotesUrl}/property/${property_id}/active`,
      { credentials: "include" },
    );
    if (!res.ok) return;
    const notes = await res.json();
    if (Array.isArray(notes) && notes.length > 0) {
      const notesField = document.getElementById("invoiceNotes");
      const alert = document.getElementById("defaultNoteAlert");
      if (notesField)
        notesField.value = notes.map((n) => n.note_text).join("\n");
      if (alert) alert.classList.remove("d-none");
    }
  } catch (err) {
    console.warn("Could not load default property notes:", err);
  }
}

function updatePropertiesForOwner() {
  const ownerSelect = document.getElementById("invoiceOwner");
  const propertySelect = document.getElementById("invoiceProperty");

  if (!ownerSelect || !propertySelect) return;

  const ownerId = ownerSelect.value;
  propertySelect.innerHTML =
    '<option value="">Select a property (optional)...</option>';

  if (ownerId) {
    const ownerProperties = properties.filter((p) => p.owner_id == ownerId);
    ownerProperties.forEach((prop) => {
      const option = document.createElement("option");
      option.value = prop.id;
      option.textContent = `${prop.address}, ${prop.city}, ${prop.state}`;
      propertySelect.appendChild(option);
    });
  }

  // Clear tenant dropdown
  const tenantSelect = document.getElementById("invoiceTenant");
  if (tenantSelect) {
    tenantSelect.innerHTML =
      '<option value="">Select a tenant (optional)...</option>';
  }
}

function setDefaultDate() {
  const dateInput = document.getElementById("invoiceDate");
  if (dateInput) {
    const today = new Date().toISOString().split("T")[0];
    dateInput.value = today;
    updateWeekFromDate(today);
  }

  const rentPeriodInput = document.getElementById("invoiceRentPeriod");
  if (rentPeriodInput) {
    const now = new Date();
    rentPeriodInput.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  }
}

function getIsoWeekInfo(dateValue) {
  const [year, month, day] = dateValue.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  if (!dateValue || Number.isNaN(date.getTime())) return null;

  const monday = new Date(date);
  monday.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  const thursday = new Date(monday);
  thursday.setUTCDate(monday.getUTCDate() + 3);
  const jan4 = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4, 12));
  const firstMonday = new Date(jan4);
  firstMonday.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7));
  const week =
    Math.floor((monday - firstMonday) / (7 * 24 * 60 * 60 * 1000)) + 1;

  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  return { year: thursday.getUTCFullYear(), week, monday, sunday };
}

function dateInputValue(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function formatWeekDates(weekInfo) {
  const options = { month: "short", day: "numeric", year: "numeric" };
  return `${weekInfo.monday.toLocaleDateString("en-US", options)} – ${weekInfo.sunday.toLocaleDateString("en-US", options)}`;
}

function updateWeekFromDate(dateValue) {
  const weekInput = document.getElementById("invoiceWeek");
  const datesLabel = document.getElementById("invoiceWeekDates");
  const badge = document.getElementById("currentWeekBadge");
  const weekInfo = getIsoWeekInfo(dateValue);
  if (!weekInfo) return;

  if (weekInput) {
    weekInput.value = `${weekInfo.year}-W${String(weekInfo.week).padStart(2, "0")}`;
  }
  if (datesLabel) datesLabel.textContent = formatWeekDates(weekInfo);
  if (badge) badge.textContent = `Wk ${weekInfo.week}`;
}

function updateDateFromWeek(weekValue) {
  const match = /^(\d{4})-W(\d{2})$/.exec(weekValue);
  if (!match) return;

  const year = Number(match[1]);
  const week = Number(match[2]);
  const jan4 = new Date(Date.UTC(year, 0, 4, 12));
  const firstMonday = new Date(jan4);
  firstMonday.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7));
  firstMonday.setUTCDate(firstMonday.getUTCDate() + (week - 1) * 7);

  const dateInput = document.getElementById("invoiceDate");
  if (dateInput) dateInput.value = dateInputValue(firstMonday);

  const selectedDate = dateInput?.value;
  const weekInfo = getIsoWeekInfo(selectedDate);
  const datesLabel = document.getElementById("invoiceWeekDates");
  const badge = document.getElementById("currentWeekBadge");
  if (datesLabel && weekInfo)
    datesLabel.textContent = formatWeekDates(weekInfo);
  if (badge) badge.textContent = `Wk ${week}`;
}

async function openAddInvoiceDialog() {
  const dialog = document.getElementById("addInvoiceDialog");
  if (dialog) {
    const form = document.getElementById("addInvoiceForm");
    form.reset();
    setDefaultDate();
    clearDefaultNoteUI();

    // Set default invoice number
    const nextNumber = await getNextInvoiceNumber();
    const invoiceNumberInput = document.getElementById("invoiceNumber");
    if (invoiceNumberInput) {
      invoiceNumberInput.value = nextNumber;
    }

    // Initialize line items with one empty row
    initLineItems();

    // Set default status
    const statusSelect = document.getElementById("invoiceStatus");
    if (statusSelect) {
      statusSelect.value = "pending";
    }

    dialog.showModal();
  }
}

async function getNextInvoiceNumber() {
  // Generate invoice number in format YY-XXX (starts at 101 per year)
  const currentYear = new Date().getFullYear();
  const twoDigitYear = String(currentYear).slice(-2);

  // Use the highest existing sequence so deleting an earlier invoice does
  // not cause a later invoice number to be generated again.
  const maxSequence = invoices.reduce((max, invoice) => {
    if (!invoice.invoice_number?.startsWith(`${twoDigitYear}-`)) {
      return max;
    }
    const sequence = Number(invoice.invoice_number.split("-").pop());
    return Number.isFinite(sequence) ? Math.max(max, sequence) : max;
  }, 100);
  const sequenceNumber = maxSequence + 1;
  return `${twoDigitYear}-${String(sequenceNumber).padStart(3, "0")}`;
}

async function saveInvoice(event) {
  event.preventDefault();
  if (isSavingInvoice) return;

  isSavingInvoice = true;
  const saveButton = document.getElementById("saveInvoiceBtn");
  const originalButtonText = saveButton?.textContent;
  if (saveButton) {
    saveButton.disabled = true;
    saveButton.textContent = "Saving...";
  }

  const form = document.getElementById("addInvoiceForm");
  const formData = new FormData(form);

  try {
    const lineItemRows = document.querySelectorAll(".line-item-row");
    const line_items = [];
    lineItemRows.forEach((row) => {
      const desc = row.querySelector(".line-item-desc").value.trim();
      const category = row.querySelector(".line-item-category").value;
      const amt = parseFloat(row.querySelector(".line-item-amount").value);
      if (desc && category && !isNaN(amt) && amt > 0) {
        line_items.push({ description: desc, category, amount: amt });
      }
    });

    if (line_items.length === 0) {
      alert(
        "Please add at least one line item with a category, description, and amount.",
      );
      return;
    }

    const dataJson = {
      lease_id: formData.get("lease_id")
        ? parseInt(formData.get("lease_id"))
        : null,
      owner_id: parseInt(formData.get("owner_id")),
      property_id: formData.get("property_id")
        ? parseInt(formData.get("property_id"))
        : null,
      invoice_number: formData.get("invoice_number"),
      invoice_date: formData.get("invoice_date"),
      due_date: formData.get("due_date") || null,
      rent_period: formData.get("rent_period")
        ? `${formData.get("rent_period")}-01`
        : null,
      description: formData.get("invoice_type") || null,
      status: formData.get("status"),
      notes: formData.get("notes") || null,
      line_items,
    };

    const response = await fetch(invoicesUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(dataJson),
      credentials: "include",
    });

    if (!response.ok) {
      const error = await response.json();
      alert(`Error: ${error.error || "Failed to save invoice"}`);
      return;
    }

    const newInvoice = await response.json();
    console.log("Invoice saved:", newInvoice);

    // Close dialog and refresh list
    document.getElementById("addInvoiceDialog").close();
    await loadInvoicesData();
  } catch (error) {
    console.error("Error saving invoice:", error);
    alert(`Error: ${error.message}`);
  } finally {
    isSavingInvoice = false;
    if (saveButton) {
      saveButton.disabled = false;
      saveButton.textContent = originalButtonText;
    }
  }
}

async function loadInvoicesData() {
  try {
    const response = await fetch(invoicesUrl, {
      credentials: "include",
    });

    if (!response.ok) {
      throw new Error("Failed to fetch invoices");
    }

    invoices = await response.json();

    // Fetch lease/tenant data for each invoice
    for (let i = 0; i < invoices.length; i++) {
      if (invoices[i].lease_id && !invoices[i].tenant_name) {
        try {
          const leaseResponse = await fetch(
            `${apiUrl}/accounting/leases/${invoices[i].lease_id}`,
            { credentials: "include" },
          );
          if (leaseResponse.ok) {
            const leaseData = await leaseResponse.json();
            // Get first tenant name from the lease
            if (leaseData.tenants && leaseData.tenants.length > 0) {
              invoices[i].tenant_name = leaseData.tenants[0].name;
            }
          }
        } catch (error) {
          console.warn(`Could not fetch lease ${invoices[i].lease_id}:`, error);
        }
      }
    }

    console.debug("Invoices loaded:", invoices);
    displayInvoices();
  } catch (error) {
    console.error("Error loading invoices:", error);
    alert(`Error loading invoices: ${error.message}`);
  }
}

function displayInvoices() {
  const tbody = document.getElementById("invoicesTableBody");
  if (!tbody) return;

  const tenantFilter = document.getElementById("invoiceTenantFilter")?.value || "";
  const leaseFilter = document.getElementById("invoiceLeaseFilter")?.value || "";
  const statusFilter = document.getElementById("invoiceStatusFilter")?.value || "";
  const filteredInvoices = invoices.filter((invoice) => {
    if (leaseFilter && String(invoice.lease_id) !== leaseFilter) return false;
    if (statusFilter && invoice.status !== statusFilter) return false;
    if (tenantFilter) {
      const associatedTenants = leaseTenantMap.get(Number(invoice.lease_id)) || [];
      const matchesLeaseTenant = associatedTenants.some(
        (tenant) => String(tenant.id) === tenantFilter,
      );
      const matchesDirectTenant =
        invoice.tenant_id != null && String(invoice.tenant_id) === tenantFilter;
      if (!matchesLeaseTenant && !matchesDirectTenant) {
        return false;
      }
    }
    return true;
  });

  updateInvoiceSummary(filteredInvoices);

  if (filteredInvoices.length === 0) {
    tbody.innerHTML =
      `<tr><td colspan="11" class="text-center text-muted py-4">${invoices.length === 0 ? "No invoices found. Click + to create one." : "No invoices match the selected filters."}</td></tr>`;
    return;
  }

  // Create a map of property addresses to colors for consistent shading
  const addressColorMap = {};
  const colors = [
    "invoice-shade-1", // Light blue
    "invoice-shade-2", // Light green
    "invoice-shade-3", // Light orange
    "invoice-shade-4", // Light pink
    "invoice-shade-5", // Light lavender
  ];
  let colorIndex = 0;

  filteredInvoices.forEach((invoice) => {
    const address = invoice.property_address || "—";
    if (!addressColorMap[address]) {
      addressColorMap[address] = colors[colorIndex % colors.length];
      colorIndex++;
    }
  });

  tbody.innerHTML = filteredInvoices
    .map((invoice) => {
      const statusBadgeClass = getStatusBadgeClass(invoice.status);
      const invoiceDate = formatDate(invoice.invoice_date);
      const weekInfo = getIsoWeekInfo(invoice.invoice_date);
      const reportingWeek = weekInfo
        ? `Week ${weekInfo.week}<br><small class="text-muted">${escapeHtml(formatWeekDates(weekInfo))}</small>`
        : "—";
      const dueDate = invoice.due_date ? formatDate(invoice.due_date) : "—";
      const address = invoice.property_address || "—";
      const shadeClass = addressColorMap[address];

      const totalPaid = parseFloat(invoice.total_paid) || 0;
      const invoiceAmount = parseFloat(invoice.amount) || 0;
      const remaining = invoiceAmount - totalPaid;
      const isPartial = totalPaid > 0 && remaining > 0.005;

      const amountCell = isPartial
        ? `<div>${formatCurrency(invoiceAmount)}</div>
           <div style="font-size:0.8em;color:#666;">paid ${formatCurrency(totalPaid)}</div>`
        : formatCurrency(invoice.amount);

      const partialBadge = isPartial
        ? `<span class="badge bg-warning text-dark ms-1">Partial</span>`
        : "";

      return `
        <tr class="${shadeClass}${isPartial ? " table-warning" : ""}">
          <td><strong>${escapeHtml(invoice.invoice_number)}</strong></td>
          <td>${escapeHtml(invoice.tenant_name || "—")}</td>
          <td>${
            invoice.property_address
              ? `${escapeHtml(invoice.property_address)}`
              : "—"
          }</td>
          <td>${escapeHtml(invoice.lease_number || "—")}</td>
          <td class="text-end">${amountCell}</td>
          <td>${invoiceDate}</td>
          <td>${reportingWeek}</td>
          <td>${formatRentPeriod(invoice.rent_period)}</td>
          <td>${dueDate}</td>
          <td><span class="badge ${statusBadgeClass}">${escapeHtml(invoice.status)}</span>${partialBadge}</td>
          <td class="no-print">
            <button class="btn btn-sm btn-info print-btn" data-id="${invoice.id}" title="Print Invoice">🖨️</button>
            <button class="btn btn-sm btn-danger delete-btn" data-id="${invoice.id}" title="Delete Invoice">🗑️</button>
          </td>
        </tr>
      `;
    })
    .join("");

  // Add event listeners for action buttons
  tbody.querySelectorAll(".print-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const invoiceId = parseInt(e.target.dataset.id);
      showPrintDialog(invoiceId);
    });
  });

  tbody.querySelectorAll(".delete-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const invoiceId = parseInt(e.target.dataset.id);
      deleteInvoice(invoiceId);
    });
  });
}

function updateInvoiceSummary(filteredInvoices) {
  const activeInvoices = filteredInvoices.filter(
    (invoice) => invoice.status !== "cancelled",
  );
  const total = activeInvoices.reduce(
    (sum, invoice) => sum + (parseFloat(invoice.amount) || 0),
    0,
  );
  const paid = activeInvoices.reduce(
    (sum, invoice) => sum + (parseFloat(invoice.total_paid) || 0),
    0,
  );
  // Per-invoice so an overpaid invoice can't offset another invoice's balance
  const outstanding = activeInvoices.reduce(
    (sum, invoice) =>
      sum +
      Math.max(
        0,
        (parseFloat(invoice.amount) || 0) -
          (parseFloat(invoice.total_paid) || 0),
      ),
    0,
  );
  const count = document.getElementById("invoiceSummaryCount");
  const totalElement = document.getElementById("invoiceSummaryTotal");
  const paidElement = document.getElementById("invoiceSummaryPaid");
  const outstandingElement = document.getElementById("invoiceSummaryOutstanding");

  if (count) count.textContent = `${filteredInvoices.length} invoice${filteredInvoices.length === 1 ? "" : "s"}`;
  if (totalElement) totalElement.textContent = formatCurrency(total);
  if (paidElement) paidElement.textContent = formatCurrency(paid);
  if (outstandingElement) outstandingElement.textContent = formatCurrency(outstanding);
}

function getStatusBadgeClass(status) {
  switch (status) {
    case "paid":
      return "bg-success";
    case "sent":
      return "bg-info";
    case "pending":
      return "bg-warning";
    case "cancelled":
      return "bg-danger";
    default:
      return "bg-secondary";
  }
}

function formatCurrency(amount) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(amount);
}

function formatRentPeriod(value) {
  // Read year/month from the string so timezone conversion can't shift the month.
  const match = String(value || "").match(/^(\d{4})-(\d{2})/);
  if (!match) return "—";
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  return `${months[Number(match[2]) - 1]} ${match[1]}`;
}

function formatDate(dateString) {
  if (!dateString) return "—";
  return new Date(dateString).toLocaleDateString("en-US");
}

function escapeHtml(text) {
  if (!text) return "";
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

async function showPrintDialog(invoiceId) {
  try {
    const invoice = invoices.find((i) => i.id === invoiceId);
    if (!invoice) {
      alert("Invoice not found");
      return;
    }

    // Fetch line items for this invoice
    try {
      const lineItemsResponse = await fetch(`${invoicesUrl}/${invoiceId}`, {
        credentials: "include",
      });
      if (lineItemsResponse.ok) {
        const invoiceDetail = await lineItemsResponse.json();
        invoice.line_items = invoiceDetail.line_items || [];
      }
    } catch (error) {
      console.warn("Could not fetch invoice line items:", error);
    }

    // If invoice has a lease_id, fetch all tenants for that lease
    if (invoice.lease_id) {
      try {
        const leaseResponse = await fetch(
          `/accounting/leases/${invoice.lease_id}`,
        );
        if (leaseResponse.ok) {
          const leaseData = await leaseResponse.json();
          invoice.lease_tenants = leaseData.tenants || [];
        }
      } catch (error) {
        console.warn("Could not fetch lease tenants:", error);
      }
    }

    // Fetch company settings
    let settings = {};
    try {
      const settingsResponse = await fetch("/accounting/company-settings");
      if (settingsResponse.ok) {
        settings = await settingsResponse.json();
      }
    } catch (error) {
      console.warn("Could not fetch company settings:", error);
    }

    const printContent = document.getElementById("printContent");
    if (printContent) {
      printContent.innerHTML = generateInvoiceHTML(invoice, settings);
      document.getElementById("printInvoiceDialog").showModal();
    }
  } catch (error) {
    console.error("Error showing print dialog:", error);
    alert(`Error: ${error.message}`);
  }
}

function initLineItems() {
  const container = document.getElementById("lineItemsContainer");
  if (container) container.innerHTML = "";
  addLineItem();
  recalcLineItemsTotal();
}

function addLineItem(desc = "", amount = "", category = "") {
  const container = document.getElementById("lineItemsContainer");
  if (!container) return;
  const row = document.createElement("div");
  row.className = "line-item-row d-flex gap-2 align-items-center mb-2";
  row.innerHTML = `
    <select class="form-control form-control-sm line-item-category" required aria-label="Charge category">
      <option value="">Category...</option>
      <option value="rent" ${category === "rent" ? "selected" : ""}>Rent</option>
      <option value="late_fee" ${category === "late_fee" ? "selected" : ""}>Late fee</option>
      <option value="security_deposit" ${category === "security_deposit" ? "selected" : ""}>Security deposit</option>
      <option value="utility" ${category === "utility" ? "selected" : ""}>Utility</option>
      <option value="repair" ${category === "repair" ? "selected" : ""}>Repair</option>
      <option value="other" ${category === "other" ? "selected" : ""}>Other</option>
    </select>
    <input type="text" class="form-control form-control-sm line-item-desc" placeholder="Description (e.g., Weekly rent)" value="${escapeHtml(String(desc))}" />
    <input type="number" class="form-control form-control-sm line-item-amount" placeholder="0.00" step="0.01" min="0" value="${amount}" />
    <button type="button" class="btn btn-sm btn-outline-danger line-item-remove" title="Remove">✕</button>
  `;
  container.appendChild(row);
  row.querySelector(".line-item-remove").addEventListener("click", () => {
    row.remove();
    recalcLineItemsTotal();
  });
  row
    .querySelector(".line-item-amount")
    .addEventListener("input", recalcLineItemsTotal);
  return row;
}

function recalcLineItemsTotal() {
  let total = 0;
  document.querySelectorAll(".line-item-row").forEach((row) => {
    total += parseFloat(row.querySelector(".line-item-amount").value) || 0;
  });
  const totalEl = document.getElementById("lineItemsTotal");
  if (totalEl) totalEl.textContent = formatCurrency(total);
  const hiddenAmt = document.getElementById("invoiceAmount");
  if (hiddenAmt) hiddenAmt.value = total.toFixed(2);
}

function generateInvoiceHTML(invoice, settings = {}) {
  const invoiceDate = formatDate(invoice.invoice_date);
  const weekInfo = getIsoWeekInfo(invoice.invoice_date);
  const reportingWeek = weekInfo
    ? `Week ${weekInfo.week} (${formatWeekDates(weekInfo)})`
    : "Not specified";
  const dueDate = invoice.due_date
    ? formatDate(invoice.due_date)
    : "Not specified";
  const amount = formatCurrency(invoice.amount);

  // Get settings with defaults
  const companyName = settings.company_name || "OKPM LLC";
  const contactName = settings.invoice_contact_name || "Tim Kent";
  const contactPhone = settings.invoice_contact_phone || "801-367-6587";
  const contactEmail = settings.invoice_contact_email || "";
  const companyAddress = settings.company_address || "149 S Canyon View Drive";
  const companyCity = settings.company_city || "Elk Ridge";
  const companyState = settings.company_state || "UT";
  const companyZip = settings.company_zip || "84651";

  return `
    <div style="font-family: Arial, sans-serif; color: #333; line-height: 1.6;">
      <!-- Header -->
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 30px; border-bottom: 2px solid #007bff; padding-bottom: 20px;">
        <div>
          <h1 style="margin: 0; color: #007bff;">INVOICE</h1>
          <p style="margin: 5px 0; color: #333; font-weight: bold;">${escapeHtml(companyName)}</p>
          <p style="margin: 5px 0; color: #666; font-size: 14px;">${escapeHtml(companyAddress)}, ${escapeHtml(companyCity)}, ${escapeHtml(companyState)} ${escapeHtml(companyZip)}</p>
        </div>
        <div style="text-align: right;">
          <p style="margin: 0; font-weight: bold;">Invoice #: ${escapeHtml(invoice.invoice_number)}</p>
          <p style="margin: 5px 0;">Date: ${invoiceDate}</p>
          <p style="margin: 5px 0;">Reporting week: ${escapeHtml(reportingWeek)}</p>
          <p style="margin: 5px 0;">Due: ${dueDate}</p>
        </div>
      </div>

      <!-- Bill To / From -->
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-bottom: 30px;">
        <div>
          <h3 style="margin: 0 0 10px 0; color: #007bff; font-size: 14px; text-transform: uppercase;">Contact:</h3>
          <p style="margin: 0 0 5px 0;"><strong>${escapeHtml(contactName)}</strong></p>
          <p style="margin: 0 0 5px 0;">Phone: ${escapeHtml(contactPhone)}</p>
          ${contactEmail ? `<p style="margin: 0 0 5px 0;">Email: ${escapeHtml(contactEmail)}</p>` : ""}
        </div>
        <div>
          <h3 style="margin: 0 0 10px 0; color: #007bff; font-size: 14px; text-transform: uppercase;">Bill To:</h3>
          ${
            invoice.lease_tenants && invoice.lease_tenants.length > 0
              ? `
            <p style="margin: 0 0 5px 0;"><strong>Tenants:</strong></p>
            ${invoice.lease_tenants
              .map(
                (tenant) =>
                  `<p style="margin: 0 0 3px 0;">• ${escapeHtml(tenant.name)}</p>`,
              )
              .join("")}
          `
              : `<p style="margin: 0 0 5px 0;"><strong>${escapeHtml(invoice.tenant_name || "")}</strong></p>`
          }
          ${
            invoice.property_address
              ? `<p style="margin: 10px 0 5px 0;"><strong>Property:</strong></p>
                 <p style="margin: 0 0 5px 0;">${escapeHtml(invoice.property_address)}</p>
                 <p style="margin: 0 0 5px 0;">${escapeHtml(invoice.property_city)}, ${escapeHtml(invoice.property_state)} ${escapeHtml(invoice.property_zip)}</p>`
              : ""
          }
        </div>
      </div>

      <!-- Items Table -->
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
        <thead>
          <tr style="background-color: #f0f0f0; border-bottom: 2px solid #007bff;">
            <th style="padding: 12px; text-align: left; font-weight: bold;">Description</th>
            <th style="padding: 12px; text-align: right; font-weight: bold;">Amount</th>
          </tr>
        </thead>
        <tbody>
          ${
            invoice.line_items && invoice.line_items.length > 0
              ? invoice.line_items
                  .map(
                    (item) => `
          <tr style="border-bottom: 1px solid #ddd;">
            <td style="padding: 12px; text-align: left;">${escapeHtml(formatCategory(item.category))}${item.category ? " - " : ""}${escapeHtml(item.description)}</td>
            <td style="padding: 12px; text-align: right; font-weight: bold;">${formatCurrency(parseFloat(item.amount))}</td>
          </tr>`,
                  )
                  .join("")
              : `
          <tr style="border-bottom: 1px solid #ddd;">
            <td style="padding: 12px; text-align: left;">${escapeHtml(invoice.description || "")}</td>
            <td style="padding: 12px; text-align: right; font-weight: bold;">${amount}</td>
          </tr>`
          }
        </tbody>
      </table>

      <!-- Total -->
      <div style="display: flex; justify-content: flex-end; margin-bottom: 30px;">
        <div style="width: 300px;">
          <div style="display: flex; justify-content: space-between; padding: 10px; border-top: 2px solid #007bff; border-bottom: 2px solid #007bff; font-size: 18px; font-weight: bold; color: #007bff;">
            <span>TOTAL DUE:</span>
            <span>${amount}</span>
          </div>
        </div>
      </div>

      <!-- Notes -->
      ${
        invoice.notes
          ? `
        <div style="background-color: #f9f9f9; padding: 15px; border-left: 4px solid #007bff; margin-bottom: 20px;">
          <h4 style="margin: 0 0 10px 0; color: #007bff;">Notes:</h4>
          <p style="margin: 0; white-space: pre-wrap;">${escapeHtml(invoice.notes)}</p>
        </div>
      `
          : ""
      }

      <!-- Footer -->
      <div style="text-align: center; color: #999; font-size: 12px; margin-top: 40px; padding-top: 20px; border-top: 1px solid #ddd;">
        <p>Thank you for your business!</p>
        <p>Please make payment within the due date to avoid late fees.</p>
      </div>
    </div>
  `;
}

function formatCategory(category) {
  const labels = {
    rent: "Rent",
    late_fee: "Late fee",
    security_deposit: "Security deposit",
    utility: "Utility",
    repair: "Repair",
    other: "Other",
  };
  return labels[category] || "";
}

function printInvoice() {
  const printContent = document.getElementById("printContent").innerHTML;
  const printWindow = window.open("", "", "height=800,width=800");
  printWindow.document.write(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>Invoice Print</title>
      <style>
        body { margin: 20px; }
        @media print {
          body { margin: 0; }
          #noprint { display: none; }
        }
      </style>
    </head>
    <body>
      ${printContent}
      <div id="noprint" style="margin-top: 20px; text-align: center;">
        <p><em>This window will close after printing</em></p>
      </div>
    </body>
    </html>
  `);
  printWindow.document.close();
  setTimeout(() => {
    printWindow.print();
    printWindow.close();
  }, 250);
}

async function deleteInvoice(invoiceId) {
  if (!confirm("Are you sure you want to delete this invoice?")) {
    return;
  }

  try {
    const response = await fetch(`${invoicesUrl}/${invoiceId}`, {
      method: "DELETE",
      credentials: "include",
    });

    if (!response.ok) {
      throw new Error("Failed to delete invoice");
    }

    await loadInvoicesData();
  } catch (error) {
    console.error("Error deleting invoice:", error);
    alert(`Error: ${error.message}`);
  }
}
