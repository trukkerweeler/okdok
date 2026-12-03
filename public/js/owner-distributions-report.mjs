import { loadHeaderFooter, getApiUrl } from "./utils.mjs";

loadHeaderFooter();
const apiUrl = await getApiUrl();
const ownersUrl = `${apiUrl}/accounting/owners`;
const reportUrl = `${apiUrl}/accounting/reports/owner-distributions`;

const currency = new Intl.NumberFormat(undefined, {
  style: "currency",
  currency: "USD",
});
const COLORS = [
  "#2c7be5",
  "#e5532c",
  "#2ca25f",
  "#9b59b6",
  "#f39c12",
  "#16a5a5",
  "#c2185b",
  "#607d8b",
];
const TOTAL_COLOR = "#222222";

let chart = null;

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

async function init() {
  setDefaultDates();
  document.getElementById("distFilters").addEventListener("submit", (e) => {
    e.preventDefault();
    loadReport();
  });
  await loadOwners();
  await loadReport();
}

function toIsoDate(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function setDefaultDates() {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth() - 11, 1);
  document.getElementById("distStart").value = toIsoDate(start);
  document.getElementById("distEnd").value = toIsoDate(today);
}

async function loadOwners() {
  try {
    const response = await fetch(ownersUrl, { credentials: "include" });
    if (!response.ok) throw new Error("Unable to load owners");
    const owners = await response.json();
    owners.sort((a, b) => a.name.localeCompare(b.name));
    const select = document.getElementById("distOwner");
    owners.forEach((owner) => {
      const option = document.createElement("option");
      option.value = owner.id;
      option.textContent = owner.name;
      select.appendChild(option);
    });
  } catch (error) {
    showMessage(error.message);
  }
}

async function loadReport() {
  const params = new URLSearchParams();
  const ownerId = document.getElementById("distOwner").value;
  const start = document.getElementById("distStart").value;
  const end = document.getElementById("distEnd").value;
  if (ownerId) params.set("owner_id", ownerId);
  if (start) params.set("start_date", start);
  if (end) params.set("end_date", end);

  showMessage("Loading...");
  try {
    const response = await fetch(`${reportUrl}?${params}`, {
      credentials: "include",
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || "Unable to load distributions");
    }
    const distributions = await response.json();
    if (!distributions.length) {
      showMessage("No distributions found for the selected filters.");
    } else {
      showMessage("");
    }
    renderChart(distributions, start, end);
  } catch (error) {
    showMessage(error.message);
    renderChart([], start, end);
  }
}

function showMessage(text) {
  document.getElementById("distMessage").textContent = text;
}

function monthKey(isoDate) {
  return isoDate.slice(0, 7);
}

function buildMonthKeys(distributions, start, end) {
  const first = start ? monthKey(start) : distributions[0]?.date.slice(0, 7);
  const last = end
    ? monthKey(end)
    : distributions[distributions.length - 1]?.date.slice(0, 7);
  if (!first || !last) return [];

  const keys = [];
  let [year, month] = first.split("-").map(Number);
  const [lastYear, lastMonth] = last.split("-").map(Number);
  while (year < lastYear || (year === lastYear && month <= lastMonth)) {
    keys.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return keys;
}

function formatMonthLabel(key) {
  const [year, month] = key.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString(undefined, {
    month: "short",
    year: "numeric",
  });
}

function buildSeries(distributions, monthKeys) {
  const indexByMonth = new Map(monthKeys.map((key, i) => [key, i]));
  const byOwner = new Map();
  const emptySeries = (name) => ({
    name,
    grossCents: new Array(monthKeys.length).fill(0),
    netCents: new Array(monthKeys.length).fill(0),
    counts: new Array(monthKeys.length).fill(0),
  });

  distributions.forEach((dist) => {
    const index = indexByMonth.get(monthKey(dist.date));
    if (index === undefined) return;
    const name = dist.owner_name || `Owner ${dist.owner_id}`;
    if (!byOwner.has(name)) byOwner.set(name, emptySeries(name));
    const series = byOwner.get(name);
    series.grossCents[index] += Math.round(parseFloat(dist.gross_amount) * 100);
    series.netCents[index] += Math.round(parseFloat(dist.net_amount) * 100);
    series.counts[index] += 1;
  });

  const owners = [...byOwner.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  owners.forEach((series, i) => {
    series.color = COLORS[i % COLORS.length];
  });

  if (owners.length > 1) {
    const total = emptySeries("All owners");
    total.color = TOTAL_COLOR;
    owners.forEach((series) => {
      monthKeys.forEach((_, i) => {
        total.grossCents[i] += series.grossCents[i];
        total.netCents[i] += series.netCents[i];
        total.counts[i] += series.counts[i];
      });
    });
    owners.push(total);
  }
  return owners;
}

function makeDataset(series, kind, cents) {
  const isNet = kind === "Net";
  return {
    label: `${series.name} - ${kind}`,
    data: cents.map((c) => c / 100),
    counts: series.counts,
    borderColor: series.color,
    backgroundColor: series.color,
    borderDash: isNet ? [6, 4] : [],
    borderWidth: series.name === "All owners" ? 3 : 2,
    tension: 0.25,
    pointStyle: isNet ? "rectRot" : "circle",
    pointRadius: 5,
    pointHoverRadius: 8,
    pointHitRadius: 10,
  };
}

function buildDatasets(seriesList) {
  return seriesList.flatMap((series) => [
    makeDataset(series, "Gross", series.grossCents),
    makeDataset(series, "Net", series.netCents),
  ]);
}

// Average only covers months that had at least one distribution
function averageCents(cents, counts) {
  const activeMonths = counts.filter((c) => c > 0).length;
  if (!activeMonths) return 0;
  return cents.reduce((sum, c) => sum + c, 0) / activeMonths;
}

function sumCents(cents) {
  return cents.reduce((sum, c) => sum + c, 0);
}

function renderSummary(seriesList) {
  const body = document.getElementById("distSummaryBody");
  body.innerHTML = "";

  seriesList.forEach((series) => {
    const row = document.createElement("tr");
    if (series.name === "All owners") row.className = "fw-bold";
    [
      series.name,
      sumCents(series.counts),
      series.counts.filter((c) => c > 0).length,
      currency.format(sumCents(series.grossCents) / 100),
      currency.format(sumCents(series.netCents) / 100),
      currency.format(averageCents(series.grossCents, series.counts) / 100),
      currency.format(averageCents(series.netCents, series.counts) / 100),
    ].forEach((value, i) => {
      const cell = document.createElement("td");
      cell.textContent = value;
      if (i > 0) cell.className = "amount";
      row.appendChild(cell);
    });
    body.appendChild(row);
  });

  document.getElementById("distSummaryNote").textContent = seriesList.length
    ? "Gross = paid to owner + reimbursed expenses + management fees. Net = gross less reimbursed expenses (management fees are not deducted). Monthly average = total divided by the number of months that had a distribution."
    : "";
}

function averageDataset(series, kind, cents, monthCount) {
  const average = Math.round(averageCents(cents, series.counts)) / 100;
  return {
    label: `${series.name} - ${kind} average`,
    data: new Array(monthCount).fill(average),
    isAverage: true,
    borderColor: series.color,
    borderWidth: 1,
    borderDash: [2, 4],
    pointRadius: 0,
    pointHoverRadius: 0,
    pointHitRadius: 0,
  };
}

function renderChart(distributions, start, end) {
  const monthKeys = buildMonthKeys(distributions, start, end);
  const seriesList = buildSeries(distributions, monthKeys);
  const datasets = buildDatasets(seriesList);
  renderSummary(seriesList);

  // With a single series, draw its period averages as reference lines
  if (seriesList.length === 1) {
    const [series] = seriesList;
    datasets.push(
      averageDataset(series, "Gross", series.grossCents, monthKeys.length),
      averageDataset(series, "Net", series.netCents, monthKeys.length),
    );
  }

  if (chart) chart.destroy();
  chart = new Chart(document.getElementById("distChart"), {
    type: "line",
    data: { labels: monthKeys.map(formatMonthLabel), datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "nearest", intersect: true },
      scales: {
        y: {
          beginAtZero: true,
          ticks: { callback: (value) => currency.format(value) },
        },
      },
      plugins: {
        tooltip: {
          callbacks: {
            label: (ctx) => {
              if (ctx.dataset.isAverage) {
                return `${ctx.dataset.label}: ${currency.format(ctx.parsed.y)}`;
              }
              const count = ctx.dataset.counts[ctx.dataIndex];
              const noun = count === 1 ? "distribution" : "distributions";
              return `${ctx.dataset.label}: ${currency.format(ctx.parsed.y)} (${count} ${noun})`;
            },
          },
        },
      },
    },
  });
}
