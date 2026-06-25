const storeKey = "yerelOnMuhasebeV1";
const today = () => new Date().toISOString().slice(0, 10);
const monthStart = () => today().slice(0, 8) + "01";
const id = () => crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
const money = value => new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY" }).format(Number(value || 0));
const number = value => Number(String(value ?? 0).replace(",", ".")) || 0;
const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[char]));

let state = load();

function initialState() {
  return {
    contacts: [],
    products: [],
    stockMoves: [],
    invoices: [],
    transactions: [],
    accounts: [
      { id: id(), type: "Kasa", name: "Merkez Kasa", currency: "TL", openingBalance: 0 },
      { id: id(), type: "Banka", name: "Banka Hesabı", currency: "TL", openingBalance: 0 }
    ],
    checks: [],
    settings: {
      companyName: "",
      companyTaxNo: "",
      companyPhone: "",
      companyEmail: "",
      theme: "light",
      companyAddress: ""
    }
  };
}

function load() {
  const raw = localStorage.getItem(storeKey);
  if (!raw) return initialState();
  try {
    return normalizeState(JSON.parse(raw));
  } catch {
    return initialState();
  }
}

function normalizeState(parsed = {}) {
  const fresh = initialState();
  return {
    contacts: parsed.contacts || [],
    products: parsed.products || [],
    stockMoves: parsed.stockMoves || [],
    invoices: parsed.invoices || [],
    transactions: parsed.transactions || [],
    accounts: parsed.accounts?.length ? parsed.accounts : fresh.accounts,
    checks: parsed.checks || [],
    settings: { ...fresh.settings, ...(parsed.settings || {}) }
  };
}

function save() {
  localStorage.setItem(storeKey, JSON.stringify(state));
}

function qs(selector, root = document) {
  return root.querySelector(selector);
}

function qsa(selector, root = document) {
  return [...root.querySelectorAll(selector)];
}

function toast(message) {
  const el = qs("#toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 2200);
}

function applyTheme() {
  const dark = state.settings.theme === "dark";
  document.body.classList.toggle("dark", dark);
  qs("#toggleTheme").textContent = dark ? "Açık Tema" : "Koyu Tema";
}

function toggleTheme() {
  state.settings.theme = state.settings.theme === "dark" ? "light" : "dark";
  save();
  applyTheme();
}

function byId(collection, itemId) {
  return state[collection].find(item => item.id === itemId);
}

function contactName(itemId) {
  return byId("contacts", itemId)?.name || "";
}

function accountName(itemId) {
  return byId("accounts", itemId)?.name || "";
}

function productName(itemId) {
  return byId("products", itemId)?.name || "";
}

function setSelects(selector, html) {
  qsa(selector).forEach(el => {
    const current = el.value;
    el.innerHTML = html;
    if (current) el.value = current;
  });
}

function dateInRange(date, start, end) {
  if (!date) return false;
  if (start && date < start) return false;
  if (end && date > end) return false;
  return true;
}

function invoiceTotals(invoice) {
  const lines = invoice.items || [];
  const subtotal = lines.reduce((sum, line) => {
    const base = number(line.quantity) * number(line.price);
    return sum + base - base * number(line.discount) / 100;
  }, 0);
  const vat = lines.reduce((sum, line) => {
    const base = number(line.quantity) * number(line.price);
    const discounted = base - base * number(line.discount) / 100;
    return sum + discounted * number(line.vat) / 100;
  }, 0);
  return { subtotal, vat, grand: subtotal + vat };
}

function invoicePaid(invoice) {
  return state.transactions
    .filter(item => item.invoiceId === invoice.id)
    .reduce((sum, item) => sum + number(item.amount), 0);
}

function invoiceBalance(invoice) {
  if (invoice.status === "İptal") return 0;
  return Math.max(0, invoiceTotals(invoice).grand - invoicePaid(invoice));
}

function accountBalance(accountId) {
  const account = byId("accounts", accountId);
  let balance = number(account?.openingBalance);
  state.transactions.forEach(item => {
    if (item.type === "Transfer") {
      if (item.accountId === accountId) balance -= number(item.amount);
      if (item.targetAccountId === accountId) balance += number(item.amount);
      return;
    }
    if (item.accountId !== accountId) return;
    if (["Tahsilat", "Gelir"].includes(item.type)) balance += number(item.amount);
    if (["Ödeme", "Gider"].includes(item.type)) balance -= number(item.amount);
  });
  return balance;
}

function contactBalance(contactId) {
  let receivable = 0;
  let payable = 0;
  state.invoices.filter(item => item.contactId === contactId && item.status !== "İptal").forEach(invoice => {
    const total = invoiceTotals(invoice).grand;
    if (invoice.type === "Satış") receivable += total;
    if (invoice.type === "Alış") payable += total;
  });
  state.transactions.filter(item => item.contactId === contactId).forEach(item => {
    if (["Tahsilat", "Gelir"].includes(item.type)) receivable -= number(item.amount);
    if (["Ödeme", "Gider"].includes(item.type)) payable -= number(item.amount);
  });
  return { receivable, payable, net: receivable - payable };
}

function stockOf(productId) {
  let stock = number(byId("products", productId)?.stock);
  state.stockMoves.filter(item => item.productId === productId).forEach(item => {
    if (["Giriş", "İade"].includes(item.type)) stock += number(item.quantity);
    if (["Çıkış", "Fire"].includes(item.type)) stock -= number(item.quantity);
  });
  state.invoices.filter(item => item.status !== "İptal").forEach(invoice => {
    (invoice.items || []).filter(line => line.productId === productId).forEach(line => {
      if (invoice.type === "Alış") stock += number(line.quantity);
      if (invoice.type === "Satış") stock -= number(line.quantity);
    });
  });
  return stock;
}

function monthKey(date) {
  return String(date || "").slice(0, 7);
}

function monthLabel(key) {
  if (!key) return "";
  const [year, month] = key.split("-");
  return `${month}.${year.slice(2)}`;
}

function lastMonths(count) {
  const list = [];
  const base = new Date();
  for (let i = count - 1; i >= 0; i--) {
    const date = new Date(base.getFullYear(), base.getMonth() - i, 1);
    list.push(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`);
  }
  return list;
}

function setOptions() {
  const contactOptions = `<option value="">Seçiniz</option>${state.contacts.map(item => `<option value="${item.id}">${esc(item.name)}</option>`).join("")}`;
  const accountOptions = `<option value="">Seçiniz</option>${state.accounts.map(item => `<option value="${item.id}">${esc(item.name)}</option>`).join("")}`;
  const invoiceOptions = `<option value="">Seçiniz</option>${state.invoices.map(item => `<option value="${item.id}">${esc(item.number || item.id.slice(0, 8))} - ${esc(contactName(item.contactId))}</option>`).join("")}`;
  setSelects("select[name='contactId']", contactOptions);
  setSelects("select[name='accountId']", accountOptions);
  setSelects("select[name='targetAccountId']", accountOptions);
  setSelects("select[name='invoiceId']", invoiceOptions);
  qsa("select[name='productId']").forEach(fillProductSelect);
}

function fillProductSelect(select) {
  const current = select.value;
  select.innerHTML = `<option value="">Ürün seç</option>${state.products.map(item => `<option value="${item.id}">${esc(item.name)}</option>`).join("")}`;
  if (current) select.value = current;
}

function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function resetForm(formId) {
  const form = qs("#" + formId);
  form.reset();
  qs("input[name='id']", form).value = "";
  if (formId === "invoiceForm") {
    qs("#invoiceLines").innerHTML = "";
    addInvoiceLine();
    qs("[name='date']", form).value = today();
    qs("[name='dueDate']", form).value = today();
    qs("[name='paidAmount']", form).value = 0;
    updateInvoicePreview();
  }
}

function upsert(collection, item) {
  if (item.id) {
    state[collection] = state[collection].map(existing => existing.id === item.id ? { ...existing, ...item } : existing);
  } else {
    state[collection].push({ ...item, id: id() });
  }
  save();
  render();
}

function remove(collection, itemId) {
  if (!confirm("Bu kayıt silinsin mi?")) return;
  state[collection] = state[collection].filter(item => item.id !== itemId);
  if (collection === "invoices") state.transactions = state.transactions.filter(item => item.invoiceId !== itemId);
  save();
  render();
  toast("Kayıt silindi");
}

function edit(collection, itemId) {
  const item = byId(collection, itemId);
  if (!item) return;
  const formId = {
    contacts: "contactForm",
    products: "productForm",
    stockMoves: "stockMoveForm",
    invoices: "invoiceForm",
    transactions: "transactionForm",
    accounts: "accountForm",
    checks: "checkForm"
  }[collection];
  const form = qs("#" + formId);
  if (collection === "invoices") {
    resetForm(formId);
    Object.entries(item).forEach(([key, value]) => {
      if (form.elements[key] && key !== "items") form.elements[key].value = value ?? "";
    });
    qs("[name='paidAmount']", form).value = 0;
    qs("#invoiceLines").innerHTML = "";
    (item.items || []).forEach(addInvoiceLine);
    updateInvoicePreview();
  } else {
    Object.entries(item).forEach(([key, value]) => {
      if (form.elements[key]) form.elements[key].value = value ?? "";
    });
  }
  toast("Kayıt forma alındı");
}

function addInvoiceLine(line = {}) {
  const template = qs("#invoiceLineTemplate").content.firstElementChild.cloneNode(true);
  fillProductSelect(qs("[name='productId']", template));
  Object.entries({
    productId: line.productId || "",
    description: line.description || "",
    quantity: line.quantity ?? 1,
    price: line.price ?? 0,
    vat: line.vat ?? 20,
    discount: line.discount ?? 0
  }).forEach(([key, value]) => qs(`[name='${key}']`, template).value = value);
  qs("#invoiceLines").appendChild(template);
  updateInvoicePreview();
}

function invoiceLineData() {
  return qsa(".invoice-line", qs("#invoiceLines")).map(line => ({
    productId: qs("[name='productId']", line).value,
    description: qs("[name='description']", line).value,
    quantity: number(qs("[name='quantity']", line).value),
    price: number(qs("[name='price']", line).value),
    vat: number(qs("[name='vat']", line).value),
    discount: number(qs("[name='discount']", line).value)
  })).filter(line => line.description || line.productId || line.quantity || line.price);
}

function updateInvoicePreview() {
  qsa(".invoice-line", qs("#invoiceLines")).forEach(line => {
    const quantity = number(qs("[name='quantity']", line).value);
    const price = number(qs("[name='price']", line).value);
    const vat = number(qs("[name='vat']", line).value);
    const discount = number(qs("[name='discount']", line).value);
    const base = quantity * price;
    const discounted = base - base * discount / 100;
    qs("strong", line).textContent = money(discounted + discounted * vat / 100);
  });
  const totals = invoiceTotals({ items: invoiceLineData() });
  qs("#invoiceSubtotal").textContent = money(totals.subtotal);
  qs("#invoiceVat").textContent = money(totals.vat);
  qs("#invoiceGrand").textContent = money(totals.grand);
}

function actionButtons(collection, itemId) {
  const extra = [];
  if (collection === "invoices") extra.push(`<button data-print-invoice="${itemId}">Yazdır</button>`);
  if (collection === "contacts") extra.push(`<button data-print-statement="${itemId}">Ekstre</button>`);
  if (collection === "products") extra.push(`<button data-print-stock="${itemId}">Hareket</button>`);
  return `<div class="row-actions">${extra.join("")}<button data-edit="${collection}" data-id="${itemId}">Düzenle</button><button data-delete="${collection}" data-id="${itemId}">Sil</button></div>`;
}

function renderContacts() {
  const search = qs("#contactSearch").value.toLocaleLowerCase("tr-TR");
  const rows = state.contacts
    .filter(item => [item.name, item.phone, item.taxNo].join(" ").toLocaleLowerCase("tr-TR").includes(search))
    .map(item => {
      const balance = contactBalance(item.id);
      return `<tr><td>${esc(item.name)}</td><td>${esc(item.type)}</td><td>${esc(item.phone)}</td><td>${money(balance.receivable)}</td><td>${money(balance.payable)}</td><td>${money(balance.net)}</td><td>${actionButtons("contacts", item.id)}</td></tr>`;
    }).join("");
  qs("#contactRows").innerHTML = rows || emptyRow(7);
}

function renderProducts() {
  const search = qs("#productSearch").value.toLocaleLowerCase("tr-TR");
  const rows = state.products
    .filter(item => [item.name, item.sku].join(" ").toLocaleLowerCase("tr-TR").includes(search))
    .map(item => {
      const stock = stockOf(item.id);
      const low = stock <= number(item.minStock);
      return `<tr><td>${esc(item.sku)}</td><td>${esc(item.name)}</td><td>${esc(item.unit)}</td><td>${stock.toLocaleString("tr-TR")}</td><td>${money(item.salePrice)}</td><td><span class="badge ${low ? "warn" : "good"}">${low ? "Düşük" : "Yeterli"}</span></td><td>${actionButtons("products", item.id)}</td></tr>`;
    }).join("");
  qs("#productRows").innerHTML = rows || emptyRow(7);
}

function renderStockMoves() {
  const search = qs("#stockMoveSearch").value.toLocaleLowerCase("tr-TR");
  const rows = state.stockMoves
    .filter(item => [productName(item.productId), item.type, item.note].join(" ").toLocaleLowerCase("tr-TR").includes(search))
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
    .map(item => `<tr><td>${esc(item.date)}</td><td>${esc(productName(item.productId))}</td><td>${esc(item.type)}</td><td>${number(item.quantity).toLocaleString("tr-TR")}</td><td>${esc(item.note)}</td><td>${actionButtons("stockMoves", item.id)}</td></tr>`)
    .join("");
  qs("#stockMoveRows").innerHTML = rows || emptyRow(6);
}

function renderInvoices() {
  const search = qs("#invoiceSearch").value.toLocaleLowerCase("tr-TR");
  const type = qs("#invoiceTypeFilter").value;
  const status = qs("#invoiceStatusFilter").value;
  const start = qs("#invoiceStart").value;
  const end = qs("#invoiceEnd").value;
  const rows = state.invoices
    .filter(item => [item.number, item.type, contactName(item.contactId)].join(" ").toLocaleLowerCase("tr-TR").includes(search))
    .filter(item => !type || item.type === type)
    .filter(item => !status || item.status === status)
    .filter(item => dateInRange(item.date, start, end))
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
    .map(item => {
      const totals = invoiceTotals(item);
      const balance = invoiceBalance(item);
      return `<tr><td>${esc(item.number)}</td><td><span class="badge ${item.type === "Satış" ? "good" : "blue"}">${esc(item.type)}</span></td><td>${esc(contactName(item.contactId))}</td><td>${esc(item.date)}</td><td>${money(totals.grand)}</td><td>${money(balance)}</td><td>${actionButtons("invoices", item.id)}</td></tr>`;
    }).join("");
  qs("#invoiceRows").innerHTML = rows || emptyRow(7);
}

function renderTransactions() {
  const search = qs("#transactionSearch").value.toLocaleLowerCase("tr-TR");
  const type = qs("#transactionTypeFilter").value;
  const start = qs("#transactionStart").value;
  const end = qs("#transactionEnd").value;
  const rows = state.transactions
    .filter(item => [item.type, item.category, item.note, accountName(item.accountId), contactName(item.contactId)].join(" ").toLocaleLowerCase("tr-TR").includes(search))
    .filter(item => !type || item.type === type)
    .filter(item => dateInRange(item.date, start, end))
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
    .map(item => `<tr><td>${esc(item.date)}</td><td>${esc(item.type)}</td><td>${esc(accountName(item.accountId))}</td><td>${esc(contactName(item.contactId))}</td><td>${money(item.amount)}</td><td>${actionButtons("transactions", item.id)}</td></tr>`)
    .join("");
  qs("#transactionRows").innerHTML = rows || emptyRow(6);
}

function renderChecks() {
  const search = qs("#checkSearch").value.toLocaleLowerCase("tr-TR");
  const rows = state.checks
    .filter(item => [item.type, item.bank, item.serial, item.status, contactName(item.contactId)].join(" ").toLocaleLowerCase("tr-TR").includes(search))
    .sort((a, b) => (a.dueDate || "").localeCompare(b.dueDate || ""))
    .map(item => `<tr><td>${esc(item.type)}</td><td>${esc(contactName(item.contactId))}</td><td>${esc(item.dueDate)}</td><td>${money(item.amount)}</td><td><span class="badge ${item.status === "Bekliyor" ? "warn" : "good"}">${esc(item.status)}</span></td><td>${actionButtons("checks", item.id)}</td></tr>`)
    .join("");
  qs("#checkRows").innerHTML = rows || emptyRow(6);
}

function renderAccounts() {
  const rows = state.accounts.map(item => `<tr><td>${esc(item.name)}</td><td>${esc(item.type)}</td><td>${money(accountBalance(item.id))}</td><td>${actionButtons("accounts", item.id)}</td></tr>`).join("");
  qs("#accountRows").innerHTML = rows || emptyRow(4);
}

function renderDashboard() {
  const accountTotal = state.accounts.reduce((sum, item) => sum + accountBalance(item.id), 0);
  const balances = state.contacts.map(item => contactBalance(item.id));
  const receivable = balances.reduce((sum, item) => sum + Math.max(0, item.receivable), 0);
  const payable = balances.reduce((sum, item) => sum + Math.max(0, item.payable), 0);
  const stockValue = state.products.reduce((sum, item) => sum + stockOf(item.id) * number(item.purchasePrice), 0);
  const start = monthStart();
  const end = today();
  const monthSales = state.invoices.filter(item => item.type === "Satış" && item.status !== "İptal" && dateInRange(item.date, start, end)).reduce((sum, item) => sum + invoiceTotals(item).grand, 0);
  const monthPurchases = state.invoices.filter(item => item.type === "Alış" && item.status !== "İptal" && dateInRange(item.date, start, end)).reduce((sum, item) => sum + invoiceTotals(item).grand, 0) + state.transactions.filter(item => item.type === "Gider" && dateInRange(item.date, start, end)).reduce((sum, item) => sum + number(item.amount), 0);
  const outputVat = state.invoices.filter(item => item.type === "Satış" && item.status !== "İptal").reduce((sum, item) => sum + invoiceTotals(item).vat, 0);
  const inputVat = state.invoices.filter(item => item.type === "Alış" && item.status !== "İptal").reduce((sum, item) => sum + invoiceTotals(item).vat, 0);
  qs("#statCash").textContent = money(accountTotal);
  qs("#statReceivable").textContent = money(receivable);
  qs("#statPayable").textContent = money(payable);
  qs("#statStock").textContent = money(stockValue);
  qs("#monthSales").textContent = money(monthSales);
  qs("#monthExpenses").textContent = money(monthPurchases);
  qs("#vatSummary").textContent = money(outputVat - inputVat);
  const months = lastMonths(6);
  const chartItems = months.flatMap(key => {
    const sales = state.invoices.filter(item => item.type === "Satış" && item.status !== "İptal" && monthKey(item.date) === key).reduce((sum, item) => sum + invoiceTotals(item).grand, 0);
    const expenses = state.invoices.filter(item => item.type === "Alış" && item.status !== "İptal" && monthKey(item.date) === key).reduce((sum, item) => sum + invoiceTotals(item).grand, 0) + state.transactions.filter(item => item.type === "Gider" && monthKey(item.date) === key).reduce((sum, item) => sum + number(item.amount), 0);
    return [
      { label: `${monthLabel(key)} Satış`, value: sales, className: "" },
      { label: `${monthLabel(key)} Gider`, value: expenses, className: "expense" }
    ];
  });
  const chartMax = Math.max(...chartItems.map(item => item.value), 1);
  qs("#monthlyChart").innerHTML = chartItems.map(item => `<div class="bar-row"><span>${esc(item.label)}</span><div class="bar-track"><div class="bar-fill ${item.className}" style="width:${item.value ? Math.max(2, item.value / chartMax * 100) : 0}%"></div></div><strong>${money(item.value)}</strong></div>`).join("");
  const dueLimit = new Date();
  dueLimit.setDate(dueLimit.getDate() + 15);
  const due = state.invoices
    .filter(item => item.status !== "İptal" && invoiceBalance(item) > 0 && item.dueDate && item.dueDate <= dueLimit.toISOString().slice(0, 10))
    .sort((a, b) => (a.dueDate || "").localeCompare(b.dueDate || ""))
    .slice(0, 8);
  qs("#dueCount").textContent = `${due.length} kayıt`;
  qs("#dueRows").innerHTML = due.map(item => `<tr><td>${esc(item.type)}</td><td>${esc(contactName(item.contactId))}</td><td>${esc(item.dueDate)}</td><td>${money(invoiceTotals(item).grand)}</td><td>${money(invoiceBalance(item))}</td></tr>`).join("") || emptyRow(5);
  const moves = [...state.transactions].sort((a, b) => (b.date || "").localeCompare(a.date || "")).slice(0, 8);
  qs("#moveCount").textContent = `${moves.length} kayıt`;
  qs("#lastMoves").innerHTML = moves.map(item => `<tr><td>${esc(item.date)}</td><td>${esc(item.type)}</td><td>${esc(accountName(item.accountId))}</td><td>${money(item.amount)}</td></tr>`).join("") || emptyRow(4);
  const overdue = state.invoices.filter(item => item.status !== "İptal" && invoiceBalance(item) > 0 && item.dueDate && item.dueDate < today());
  const lowStock = state.products.filter(item => stockOf(item.id) <= number(item.minStock));
  const negativeAccounts = state.accounts.filter(item => accountBalance(item.id) < 0);
  const alerts = [
    overdue.length ? { title: "Vadesi geçen fatura", detail: `${overdue.length} fatura için ${money(overdue.reduce((sum, item) => sum + invoiceBalance(item), 0))} açık bakiye var.` } : null,
    lowStock.length ? { title: "Düşük stok", detail: `${lowStock.length} ürün minimum stok seviyesinde veya altında.` } : null,
    negativeAccounts.length ? { title: "Negatif hesap bakiyesi", detail: `${negativeAccounts.length} kasa/banka hesabı eksi bakiyede.` } : null
  ].filter(Boolean);
  qs("#alertList").innerHTML = alerts.length ? alerts.map(item => `<div class="alert-item"><strong>${esc(item.title)}</strong><span>${esc(item.detail)}</span></div>`).join("") : `<div class="alert-item"><strong>Uyarı yok</strong><span>Güncel kayıtlar kritik bir sorun göstermiyor.</span></div>`;
}

function renderReports() {
  const start = qs("#reportStart").value;
  const end = qs("#reportEnd").value;
  const sales = state.invoices.filter(item => item.type === "Satış" && item.status !== "İptal" && dateInRange(item.date, start, end)).reduce((sum, item) => sum + invoiceTotals(item).grand, 0);
  const purchases = state.invoices.filter(item => item.type === "Alış" && item.status !== "İptal" && dateInRange(item.date, start, end)).reduce((sum, item) => sum + invoiceTotals(item).grand, 0);
  const expenses = state.transactions.filter(item => item.type === "Gider" && dateInRange(item.date, start, end)).reduce((sum, item) => sum + number(item.amount), 0);
  const outputVat = state.invoices.filter(item => item.type === "Satış" && item.status !== "İptal" && dateInRange(item.date, start, end)).reduce((sum, item) => sum + invoiceTotals(item).vat, 0);
  const inputVat = state.invoices.filter(item => item.type === "Alış" && item.status !== "İptal" && dateInRange(item.date, start, end)).reduce((sum, item) => sum + invoiceTotals(item).vat, 0);
  qs("#reportSales").textContent = money(sales);
  qs("#reportPurchases").textContent = money(purchases + expenses);
  qs("#reportNet").textContent = money(sales - purchases - expenses);
  qs("#reportVat").textContent = money(outputVat - inputVat);
  qs("#reportContacts").innerHTML = state.contacts.map(item => {
    const balance = contactBalance(item.id);
    return `<tr><td>${esc(item.name)}</td><td>${money(balance.receivable)}</td><td>${money(balance.payable)}</td><td>${money(balance.net)}</td></tr>`;
  }).join("") || emptyRow(4);
  qs("#reportStock").innerHTML = state.products
    .filter(item => stockOf(item.id) <= number(item.minStock))
    .map(item => `<tr><td>${esc(item.name)}</td><td>${stockOf(item.id).toLocaleString("tr-TR")}</td><td>${number(item.minStock).toLocaleString("tr-TR")}</td><td><span class="badge warn">Düşük</span></td></tr>`)
    .join("") || emptyRow(4);
  qs("#reportAccounts").innerHTML = state.accounts.map(item => `<tr><td>${esc(item.name)}</td><td>${esc(item.type)}</td><td>${money(accountBalance(item.id))}</td></tr>`).join("") || emptyRow(3);
  qs("#reportOverdue").innerHTML = state.invoices
    .filter(item => item.status !== "İptal" && invoiceBalance(item) > 0 && item.dueDate && item.dueDate < today())
    .sort((a, b) => (a.dueDate || "").localeCompare(b.dueDate || ""))
    .map(item => `<tr><td>${esc(item.number)}</td><td>${esc(contactName(item.contactId))}</td><td>${esc(item.dueDate)}</td><td>${money(invoiceBalance(item))}</td></tr>`)
    .join("") || emptyRow(4);
}

function emptyRow(colspan) {
  return `<tr><td colspan="${colspan}">Kayıt yok</td></tr>`;
}

function render() {
  setOptions();
  renderDashboard();
  renderContacts();
  renderProducts();
  renderStockMoves();
  renderInvoices();
  renderTransactions();
  renderChecks();
  renderAccounts();
  renderReports();
  fillCompanyForm();
}

function fillCompanyForm() {
  const form = qs("#companyForm");
  Object.entries(state.settings).forEach(([key, value]) => {
    if (form.elements[key]) form.elements[key].value = value || "";
  });
}

function submitContact(event) {
  event.preventDefault();
  const data = formData(event.currentTarget);
  upsert("contacts", data);
  resetForm("contactForm");
  toast("Cari kaydedildi");
}

function submitProduct(event) {
  event.preventDefault();
  const data = formData(event.currentTarget);
  upsert("products", {
    ...data,
    vat: number(data.vat),
    purchasePrice: number(data.purchasePrice),
    salePrice: number(data.salePrice),
    stock: number(data.stock),
    minStock: number(data.minStock)
  });
  resetForm("productForm");
  toast("Stok kaydedildi");
}

function submitStockMove(event) {
  event.preventDefault();
  const data = formData(event.currentTarget);
  upsert("stockMoves", {
    ...data,
    quantity: number(data.quantity)
  });
  resetForm("stockMoveForm");
  qs("[name='date']", qs("#stockMoveForm")).value = today();
  toast("Stok hareketi kaydedildi");
}

function submitInvoice(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = formData(form);
  const items = invoiceLineData();
  if (!items.length) {
    toast("Fatura için en az bir kalem ekleyin");
    return;
  }
  if (number(data.paidAmount) > 0 && !data.accountId) {
    toast("Ödenen tutar için hesap seçin");
    return;
  }
  const item = {
    id: data.id,
    type: data.type,
    number: data.number || `${data.type.substring(0, 1)}-${Date.now().toString().slice(-6)}`,
    date: data.date,
    dueDate: data.dueDate || data.date,
    contactId: data.contactId,
    status: data.status,
    items
  };
  const existing = item.id ? byId("invoices", item.id) : null;
  upsert("invoices", item);
  const invoice = item.id ? item : state.invoices[state.invoices.length - 1];
  const paid = number(data.paidAmount);
  if (paid > 0 && data.accountId) {
    state.transactions.push({
      id: id(),
      date: data.date,
      type: data.type === "Satış" ? "Tahsilat" : "Ödeme",
      accountId: data.accountId,
      targetAccountId: "",
      contactId: data.contactId,
      invoiceId: invoice.id,
      category: data.type === "Satış" ? "Satış Tahsilatı" : "Alış Ödemesi",
      amount: paid,
      note: `${invoice.number} fatura ödemesi`
    });
    if (paid >= invoiceTotals(invoice).grand) invoice.status = "Ödendi";
  }
  if (existing && existing.status !== item.status) {
    const saved = byId("invoices", item.id);
    if (saved) saved.status = item.status;
  }
  save();
  render();
  resetForm("invoiceForm");
  toast("Fatura kaydedildi");
}

function submitTransaction(event) {
  event.preventDefault();
  const data = formData(event.currentTarget);
  if (data.type === "Transfer" && (!data.targetAccountId || data.targetAccountId === data.accountId)) {
    toast("Transfer için farklı bir karşı hesap seçin");
    return;
  }
  const linkedInvoice = byId("invoices", data.invoiceId);
  if (linkedInvoice && number(data.amount) >= invoiceBalance(linkedInvoice)) {
    linkedInvoice.status = "Ödendi";
  }
  upsert("transactions", {
    ...data,
    amount: number(data.amount)
  });
  resetForm("transactionForm");
  qs("[name='date']", qs("#transactionForm")).value = today();
  toast("Hareket kaydedildi");
}

function submitCheck(event) {
  event.preventDefault();
  const data = formData(event.currentTarget);
  upsert("checks", {
    ...data,
    amount: number(data.amount)
  });
  resetForm("checkForm");
  toast("Çek senet kaydedildi");
}

function submitAccount(event) {
  event.preventDefault();
  const data = formData(event.currentTarget);
  upsert("accounts", {
    ...data,
    openingBalance: number(data.openingBalance)
  });
  resetForm("accountForm");
  toast("Hesap kaydedildi");
}

function submitCompany(event) {
  event.preventDefault();
  state.settings = { ...state.settings, ...formData(event.currentTarget) };
  save();
  toast("Şirket bilgileri kaydedildi");
}

function printDate() {
  return new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium", timeStyle: "short" }).format(new Date());
}

function companyHtml() {
  return `<strong>${esc(state.settings.companyName || "Şirket")}</strong><span>${esc(state.settings.companyTaxNo || "")}</span><span>${esc(state.settings.companyPhone || "")}</span><span>${esc(state.settings.companyEmail || "")}</span><span>${esc(state.settings.companyAddress || "")}</span>`;
}

function printPage(title, content) {
  const win = window.open("", "_blank");
  if (!win) {
    toast("Yazdırma penceresi açılamadı");
    return;
  }
  win.document.write(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font-family:Arial,Helvetica,sans-serif;color:#111827;margin:32px}
h1,h2,h3,p{margin:0}
.head{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #111827;padding-bottom:18px;margin-bottom:22px}
.company,.meta{display:grid;gap:5px}
.company span,.meta span{color:#475467;font-size:13px}
.box{border:1px solid #d0d5dd;border-radius:8px;padding:14px;margin:14px 0}
table{width:100%;border-collapse:collapse;margin-top:14px}
th,td{border-bottom:1px solid #e4e7ec;padding:9px;text-align:left;font-size:13px}
th{background:#f2f4f7;color:#475467}
.right{text-align:right}
.total{display:grid;gap:6px;justify-content:end;margin-top:18px}
.total div{display:flex;justify-content:space-between;gap:36px}
@media print{body{margin:18px}.no-print{display:none}}
</style></head><body>${content}<script>setTimeout(()=>print(),250)</script></body></html>`);
  win.document.close();
}

function printInvoice(invoiceId) {
  const invoice = byId("invoices", invoiceId);
  if (!invoice) return;
  const contact = byId("contacts", invoice.contactId) || {};
  const totals = invoiceTotals(invoice);
  const rows = (invoice.items || []).map((item, index) => {
    const base = number(item.quantity) * number(item.price);
    const discounted = base - base * number(item.discount) / 100;
    const total = discounted + discounted * number(item.vat) / 100;
    return `<tr><td>${index + 1}</td><td>${esc(productName(item.productId) || item.description)}</td><td>${esc(item.description)}</td><td class="right">${number(item.quantity).toLocaleString("tr-TR")}</td><td class="right">${money(item.price)}</td><td class="right">%${number(item.vat).toLocaleString("tr-TR")}</td><td class="right">%${number(item.discount).toLocaleString("tr-TR")}</td><td class="right">${money(total)}</td></tr>`;
  }).join("");
  printPage(`${invoice.number} Fatura`, `<div class="head"><div class="company">${companyHtml()}</div><div class="meta"><h1>${esc(invoice.type)} Faturası</h1><span>No: ${esc(invoice.number)}</span><span>Tarih: ${esc(invoice.date)}</span><span>Vade: ${esc(invoice.dueDate)}</span><span>Durum: ${esc(invoice.status)}</span></div></div><div class="box"><h3>Cari Bilgileri</h3><p>${esc(contact.name || "")}</p><p>${esc(contact.taxNo || "")} ${esc(contact.taxOffice || "")}</p><p>${esc(contact.phone || "")} ${esc(contact.email || "")}</p><p>${esc(contact.address || "")}</p></div><table><thead><tr><th>#</th><th>Ürün</th><th>Açıklama</th><th class="right">Miktar</th><th class="right">Fiyat</th><th class="right">KDV</th><th class="right">İskonto</th><th class="right">Tutar</th></tr></thead><tbody>${rows}</tbody></table><div class="total"><div><span>Ara Toplam</span><strong>${money(totals.subtotal)}</strong></div><div><span>KDV</span><strong>${money(totals.vat)}</strong></div><div><span>Genel Toplam</span><strong>${money(totals.grand)}</strong></div><div><span>Ödenen</span><strong>${money(invoicePaid(invoice))}</strong></div><div><span>Kalan</span><strong>${money(invoiceBalance(invoice))}</strong></div></div>`);
}

function contactLedger(contactId) {
  const rows = [];
  state.invoices.filter(item => item.contactId === contactId && item.status !== "İptal").forEach(item => {
    const amount = invoiceTotals(item).grand * (item.type === "Satış" ? 1 : -1);
    rows.push({ date: item.date, description: `${item.type} Fatura ${item.number}`, amount });
  });
  state.transactions.filter(item => item.contactId === contactId).forEach(item => {
    if (item.type === "Transfer") return;
    const sign = ["Tahsilat", "Gelir"].includes(item.type) ? -1 : 1;
    rows.push({ date: item.date, description: `${item.type} ${item.category || ""}`, amount: number(item.amount) * sign });
  });
  let balance = 0;
  return rows.sort((a, b) => (a.date || "").localeCompare(b.date || "")).map(item => {
    balance += item.amount;
    return { ...item, balance };
  });
}

function printStatement(contactId) {
  const contact = byId("contacts", contactId);
  if (!contact) return;
  const rows = contactLedger(contactId);
  const body = rows.map(item => `<tr><td>${esc(item.date)}</td><td>${esc(item.description)}</td><td class="right">${money(item.amount)}</td><td class="right">${money(item.balance)}</td></tr>`).join("");
  const balance = contactBalance(contactId);
  printPage(`${contact.name} Ekstre`, `<div class="head"><div class="company">${companyHtml()}</div><div class="meta"><h1>Cari Ekstre</h1><span>${esc(printDate())}</span></div></div><div class="box"><h3>${esc(contact.name)}</h3><p>${esc(contact.type || "")}</p><p>${esc(contact.taxNo || "")} ${esc(contact.taxOffice || "")}</p><p>${esc(contact.phone || "")} ${esc(contact.email || "")}</p><p>${esc(contact.address || "")}</p></div><table><thead><tr><th>Tarih</th><th>İşlem</th><th class="right">Tutar</th><th class="right">Bakiye</th></tr></thead><tbody>${body || `<tr><td colspan="4">Kayıt yok</td></tr>`}</tbody></table><div class="total"><div><span>Alacak</span><strong>${money(balance.receivable)}</strong></div><div><span>Borç</span><strong>${money(balance.payable)}</strong></div><div><span>Net</span><strong>${money(balance.net)}</strong></div></div>`);
}

function productMovements(productId) {
  const product = byId("products", productId);
  const rows = [{ date: "", description: "Açılış Stok", quantity: number(product?.stock), order: 0 }];
  state.stockMoves.filter(item => item.productId === productId).forEach(item => {
    const sign = ["Giriş", "İade"].includes(item.type) ? 1 : -1;
    rows.push({ date: item.date, description: `${item.type} ${item.note || ""}`, quantity: number(item.quantity) * sign, order: 1 });
  });
  state.invoices.filter(item => item.status !== "İptal").forEach(invoice => {
    (invoice.items || []).filter(line => line.productId === productId).forEach(line => {
      rows.push({ date: invoice.date, description: `${invoice.type} Fatura ${invoice.number}`, quantity: number(line.quantity) * (invoice.type === "Alış" ? 1 : -1), order: 2 });
    });
  });
  let balance = 0;
  return rows.sort((a, b) => (a.date || "").localeCompare(b.date || "") || a.order - b.order).map(item => {
    balance += item.quantity;
    return { ...item, balance };
  });
}

function printStock(productId) {
  const product = byId("products", productId);
  if (!product) return;
  const rows = productMovements(productId).map(item => `<tr><td>${esc(item.date)}</td><td>${esc(item.description)}</td><td class="right">${number(item.quantity).toLocaleString("tr-TR")}</td><td class="right">${number(item.balance).toLocaleString("tr-TR")}</td></tr>`).join("");
  printPage(`${product.name} Stok Hareketi`, `<div class="head"><div class="company">${companyHtml()}</div><div class="meta"><h1>Stok Hareketi</h1><span>${esc(printDate())}</span></div></div><div class="box"><h3>${esc(product.name)}</h3><p>Kod: ${esc(product.sku || "")}</p><p>Birim: ${esc(product.unit || "")}</p><p>Minimum Stok: ${number(product.minStock).toLocaleString("tr-TR")}</p></div><table><thead><tr><th>Tarih</th><th>İşlem</th><th class="right">Miktar</th><th class="right">Bakiye</th></tr></thead><tbody>${rows}</tbody></table>`);
}

function printReport() {
  const start = qs("#reportStart").value;
  const end = qs("#reportEnd").value;
  const sales = qs("#reportSales").textContent;
  const purchases = qs("#reportPurchases").textContent;
  const net = qs("#reportNet").textContent;
  const vat = qs("#reportVat").textContent;
  const contactRows = state.contacts.map(item => {
    const balance = contactBalance(item.id);
    return `<tr><td>${esc(item.name)}</td><td class="right">${money(balance.receivable)}</td><td class="right">${money(balance.payable)}</td><td class="right">${money(balance.net)}</td></tr>`;
  }).join("");
  printPage("Ön Muhasebe Raporu", `<div class="head"><div class="company">${companyHtml()}</div><div class="meta"><h1>Ön Muhasebe Raporu</h1><span>${esc(start)} - ${esc(end)}</span><span>${esc(printDate())}</span></div></div><div class="box"><p>Satış: <strong>${esc(sales)}</strong></p><p>Alış/Gider: <strong>${esc(purchases)}</strong></p><p>Net: <strong>${esc(net)}</strong></p><p>KDV: <strong>${esc(vat)}</strong></p></div><table><thead><tr><th>Cari</th><th class="right">Alacak</th><th class="right">Borç</th><th class="right">Net</th></tr></thead><tbody>${contactRows || `<tr><td colspan="4">Kayıt yok</td></tr>`}</tbody></table>`);
}

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function cell(value, type = "String") {
  const safeType = typeof value === "number" ? "Number" : type;
  return `<Cell><Data ss:Type="${safeType}">${esc(value)}</Data></Cell>`;
}

function sheet(name, rows) {
  return `<Worksheet ss:Name="${esc(name)}"><Table>${rows.map(row => `<Row>${row.map(value => cell(value)).join("")}</Row>`).join("")}</Table></Worksheet>`;
}

function exportExcel() {
  const summary = [
    ["Alan", "Değer"],
    ["Şirket", state.settings.companyName],
    ["Kasa Banka", state.accounts.reduce((sum, item) => sum + accountBalance(item.id), 0)],
    ["Alacak", state.contacts.reduce((sum, item) => sum + Math.max(0, contactBalance(item.id).receivable), 0)],
    ["Borç", state.contacts.reduce((sum, item) => sum + Math.max(0, contactBalance(item.id).payable), 0)]
  ];
  const contacts = [["Unvan", "Tür", "Vergi No", "Telefon", "E-posta", "Alacak", "Borç", "Net"], ...state.contacts.map(item => {
    const balance = contactBalance(item.id);
    return [item.name, item.type, item.taxNo, item.phone, item.email, balance.receivable, balance.payable, balance.net];
  })];
  const products = [["Kod", "Ad", "Birim", "KDV", "Alış", "Satış", "Mevcut", "Minimum"], ...state.products.map(item => [item.sku, item.name, item.unit, item.vat, item.purchasePrice, item.salePrice, stockOf(item.id), item.minStock])];
  const invoices = [["No", "Tip", "Cari", "Tarih", "Vade", "Durum", "Ara Toplam", "KDV", "Toplam", "Ödenen", "Kalan"], ...state.invoices.map(item => {
    const totals = invoiceTotals(item);
    return [item.number, item.type, contactName(item.contactId), item.date, item.dueDate, item.status, totals.subtotal, totals.vat, totals.grand, invoicePaid(item), invoiceBalance(item)];
  })];
  const invoiceItems = [["Fatura No", "Ürün", "Açıklama", "Miktar", "Fiyat", "KDV", "İskonto"], ...state.invoices.flatMap(invoice => (invoice.items || []).map(item => [invoice.number, productName(item.productId), item.description, item.quantity, item.price, item.vat, item.discount]))];
  const transactions = [["Tarih", "İşlem", "Hesap", "Karşı Hesap", "Cari", "Fatura", "Kategori", "Tutar", "Açıklama"], ...state.transactions.map(item => [item.date, item.type, accountName(item.accountId), accountName(item.targetAccountId), contactName(item.contactId), byId("invoices", item.invoiceId)?.number || "", item.category, item.amount, item.note])];
  const stockMoves = [["Tarih", "Ürün", "İşlem", "Miktar", "Açıklama"], ...state.stockMoves.map(item => [item.date, productName(item.productId), item.type, item.quantity, item.note])];
  const ledgers = [["Cari", "Tarih", "İşlem", "Tutar", "Bakiye"], ...state.contacts.flatMap(contact => contactLedger(contact.id).map(item => [contact.name, item.date, item.description, item.amount, item.balance]))];
  const productMoveRows = [["Ürün", "Tarih", "İşlem", "Miktar", "Bakiye"], ...state.products.flatMap(product => productMovements(product.id).map(item => [product.name, item.date, item.description, item.quantity, item.balance]))];
  const accounts = [["Hesap", "Tip", "Para Birimi", "Açılış", "Bakiye"], ...state.accounts.map(item => [item.name, item.type, item.currency, item.openingBalance, accountBalance(item.id)])];
  const checks = [["Tip", "Cari", "Banka", "Seri No", "Vade", "Tutar", "Durum", "Not"], ...state.checks.map(item => [item.type, contactName(item.contactId), item.bank, item.serial, item.dueDate, item.amount, item.status, item.note])];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${sheet("Özet", summary)}
${sheet("Cari", contacts)}
${sheet("Stok", products)}
${sheet("Faturalar", invoices)}
${sheet("Fatura Kalemleri", invoiceItems)}
${sheet("Kasa Banka", transactions)}
${sheet("Stok Hareketleri", stockMoves)}
${sheet("Cari Ekstre", ledgers)}
${sheet("Stok Dökümü", productMoveRows)}
${sheet("Hesaplar", accounts)}
${sheet("Çek Senet", checks)}
</Workbook>`;
  download(`on-muhasebe-${today()}.xls`, xml, "application/vnd.ms-excel;charset=utf-8");
  toast("Excel çıktısı hazırlandı");
}

function backupJson() {
  download(`on-muhasebe-yedek-${today()}.json`, JSON.stringify(state, null, 2), "application/json;charset=utf-8");
  toast("Yedek indirildi");
}

function restoreJson() {
  const file = qs("#restoreFile").files[0];
  if (!file) {
    toast("Yedek dosyası seçin");
    return;
  }
  if (!confirm("Mevcut kayıtlar yedek dosyası ile değiştirilecek. Devam edilsin mi?")) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      state = normalizeState(JSON.parse(reader.result));
      save();
      render();
      toast("Yedek geri yüklendi");
    } catch {
      toast("Yedek okunamadı");
    }
  };
  reader.readAsText(file);
}

function bind() {
  qs("#nav").addEventListener("click", event => {
    const button = event.target.closest("button[data-view]");
    if (!button) return;
    qsa(".nav button").forEach(item => item.classList.toggle("active", item === button));
    qsa(".view").forEach(item => item.classList.toggle("active", item.id === button.dataset.view));
    const titles = {
      dashboard: ["Panel", "Güncel özet ve hızlı işlemler"],
      contacts: ["Cari", "Müşteri ve tedarikçi kartları"],
      products: ["Stok", "Ürün, hizmet ve stok takibi"],
      invoices: ["Faturalar", "Satış ve alış faturaları"],
      payments: ["Kasa Banka", "Tahsilat, ödeme, gelir, gider ve transfer"],
      checks: ["Çek Senet", "Vadeli evrak takibi"],
      reports: ["Raporlar", "Dönem, cari, stok ve KDV raporları"],
      settings: ["Ayarlar", "Hesaplar, şirket bilgileri ve yedek"]
    };
    qs("#pageTitle").textContent = titles[button.dataset.view][0];
    qs("#pageSubtitle").textContent = titles[button.dataset.view][1];
  });
  qs("#contactForm").addEventListener("submit", submitContact);
  qs("#productForm").addEventListener("submit", submitProduct);
  qs("#stockMoveForm").addEventListener("submit", submitStockMove);
  qs("#invoiceForm").addEventListener("submit", submitInvoice);
  qs("#transactionForm").addEventListener("submit", submitTransaction);
  qs("#checkForm").addEventListener("submit", submitCheck);
  qs("#accountForm").addEventListener("submit", submitAccount);
  qs("#companyForm").addEventListener("submit", submitCompany);
  qs("#addInvoiceLine").addEventListener("click", () => addInvoiceLine());
  qs("#invoiceLines").addEventListener("input", updateInvoicePreview);
  qs("#invoiceLines").addEventListener("change", event => {
    const productSelect = event.target.closest("select[name='productId']");
    if (productSelect) {
      const line = productSelect.closest(".invoice-line");
      const product = byId("products", productSelect.value);
      if (product) {
        qs("[name='description']", line).value = product.name;
        qs("[name='price']", line).value = qs("[name='type']", qs("#invoiceForm")).value === "Satış" ? product.salePrice : product.purchasePrice;
        qs("[name='vat']", line).value = product.vat;
      }
    }
    updateInvoicePreview();
  });
  qs("#invoiceLines").addEventListener("click", event => {
    if (!event.target.matches("[data-remove-line]")) return;
    event.target.closest(".invoice-line").remove();
    if (!qs(".invoice-line", qs("#invoiceLines"))) addInvoiceLine();
    updateInvoicePreview();
  });
  qs("#transactionForm [name='invoiceId']").addEventListener("change", event => {
    const invoice = byId("invoices", event.target.value);
    if (!invoice) return;
    const form = qs("#transactionForm");
    form.elements.contactId.value = invoice.contactId;
    form.elements.type.value = invoice.type === "Satış" ? "Tahsilat" : "Ödeme";
    form.elements.category.value = invoice.type === "Satış" ? "Satış Tahsilatı" : "Alış Ödemesi";
    form.elements.amount.value = invoiceBalance(invoice).toFixed(2);
  });
  document.addEventListener("click", event => {
    const editButton = event.target.closest("[data-edit]");
    const deleteButton = event.target.closest("[data-delete]");
    const resetButton = event.target.closest("[data-reset]");
    const invoicePrintButton = event.target.closest("[data-print-invoice]");
    const statementPrintButton = event.target.closest("[data-print-statement]");
    const stockPrintButton = event.target.closest("[data-print-stock]");
    if (invoicePrintButton) printInvoice(invoicePrintButton.dataset.printInvoice);
    if (statementPrintButton) printStatement(statementPrintButton.dataset.printStatement);
    if (stockPrintButton) printStock(stockPrintButton.dataset.printStock);
    if (editButton) edit(editButton.dataset.edit, editButton.dataset.id);
    if (deleteButton) remove(deleteButton.dataset.delete, deleteButton.dataset.id);
    if (resetButton) resetForm(resetButton.dataset.reset);
  });
  ["contactSearch", "productSearch", "stockMoveSearch", "invoiceSearch", "transactionSearch", "checkSearch"].forEach(name => qs("#" + name).addEventListener("input", render));
  ["invoiceTypeFilter", "invoiceStatusFilter", "invoiceStart", "invoiceEnd", "transactionTypeFilter", "transactionStart", "transactionEnd"].forEach(name => qs("#" + name).addEventListener("change", render));
  qs("#applyReports").addEventListener("click", renderReports);
  qs("#printReport").addEventListener("click", printReport);
  qs("#exportExcel").addEventListener("click", exportExcel);
  qs("#backupJson").addEventListener("click", backupJson);
  qs("#toggleTheme").addEventListener("click", toggleTheme);
  qs("#restoreJson").addEventListener("click", restoreJson);
}

function defaults() {
  qsa("form input[type='date']").forEach(input => {
    if (!input.value) input.value = today();
  });
  ["invoiceStart", "invoiceEnd", "transactionStart", "transactionEnd"].forEach(name => qs("#" + name).value = "");
  qs("#reportStart").value = monthStart();
  qs("#reportEnd").value = today();
  addInvoiceLine();
  applyTheme();
}

bind();
defaults();
render();
