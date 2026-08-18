(() => {
  const state = {
    isAdmin: false,
    username: null,
    role: null,
    materials: [],
    entries: [],
    editingId: null,
    deletingId: null,
    filters: { from: '', to: '', q: '' }
  };

  const $ = (id) => document.getElementById(id);
  const qsAll = (sel) => Array.from(document.querySelectorAll(sel));

  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      ...options
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* non-json (export endpoints) */ }
    if (!res.ok) {
      const err = new Error((data && data.error) || 'Request failed');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function toast(message, type = '') {
    const wrap = $('toastWrap');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 3800);
  }

  function fmtDate(d) {
    if (!d) return '';
    const dt = new Date(d + 'T00:00:00');
    if (isNaN(dt)) return d;
    return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function tickClock() {
    const now = new Date();
    const time = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
    const date = now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    $('clockTime').textContent = time;
    $('clockDate').textContent = date;
  }
  tickClock();
  setInterval(tickClock, 1000);

  function setView(view) {
    ['dashboard', 'register', 'reports'].forEach(v => {
      $(`view-${v}`).classList.toggle('hidden', v !== view);
    });
    qsAll('.nav-item').forEach(item => {
      item.classList.toggle('active', item.dataset.view === view);
    });
    if (view === 'reports') { renderStockSummary(); renderMaterialsManagement(); }
  }
  qsAll('.nav-item').forEach(item => {
    item.addEventListener('click', () => setView(item.dataset.view));
  });

  async function refreshSession() {
    const data = await api('/api/auth/session');
    state.isAdmin = data.isAdmin;
    state.username = data.username;
    state.role = data.role;
    applyRoleUI();
  }

  function applyRoleUI() {
    const adminOnly = qsAll('#addEntryBtn, #addEntryBtn2,#stockExportPdfBtn, #stockExportExcelBtn');
    if (state.isAdmin) {
      $('signInBtn').classList.add('hidden');
      $('signOutBtn').classList.remove('hidden');
      $('publicFooter').classList.add('hidden');
      $('adminFooter').classList.remove('hidden');
      $('adminUsername').textContent = state.username || 'admin';
      $('adminRoleLabel').textContent = state.role === 'full'
        ? 'Full access — entries + stock.'
        : 'Entry access — issue entries only.';
      $('modeBannerText').textContent = 'Admin Mode';
      adminOnly.forEach(b => b.classList.remove('hidden'));
    } else {
      $('signInBtn').classList.remove('hidden');
      $('signOutBtn').classList.add('hidden');
      $('publicFooter').classList.remove('hidden');
      $('adminFooter').classList.add('hidden');
      $('modeBannerText').textContent = 'Public View';
      adminOnly.forEach(b => b.classList.add('hidden'));
    }
    renderEntries();
    if (!$('view-reports').classList.contains('hidden')) { renderStockSummary(); renderMaterialsManagement(); }
  }

  $('signInBtn').addEventListener('click', openLoginModal);
  $('footerSignInBtn').addEventListener('click', openLoginModal);
  $('signOutBtn').addEventListener('click', doLogout);
  $('footerSignOutBtn').addEventListener('click', doLogout);

  async function doLogout() {
    await api('/api/auth/logout', { method: 'POST' });
    toast('Signed out.', 'success');
    await refreshSession();
  }

  function openLoginModal() {
    $('loginForm').reset();
    $('loginAlert').innerHTML = '';
    $('loginModalOverlay').classList.add('open');
    refreshCaptcha();
  }
  function closeLoginModal() { $('loginModalOverlay').classList.remove('open'); }
  $('loginModalClose').addEventListener('click', closeLoginModal);
  $('loginCancelBtn').addEventListener('click', closeLoginModal);

  async function refreshCaptcha() {
    const res = await fetch('/api/auth/captcha', { credentials: 'same-origin' });
    const svgText = await res.text();
    $('captchaImg').innerHTML = svgText;
  }
  $('captchaRefresh').addEventListener('click', refreshCaptcha);

  $('loginSubmitBtn').addEventListener('click', async () => {
    const username = $('l_username').value.trim();
    const password = $('l_password').value;
    const captcha = $('l_captcha').value.trim();
    if (!username || !password || !captcha) {
      $('loginAlert').innerHTML = `<div class="alert alert-error">Please fill in all fields.</div>`;
      return;
    }
    try {
      const data = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password, captcha }) });
      closeLoginModal();
      toast(`Welcome, ${data.username}.`, 'success');
      await refreshSession();
      await loadEntries();
    } catch (e) {
      $('loginAlert').innerHTML = `<div class="alert alert-error">${e.message}</div>`;
      refreshCaptcha();
      $('l_captcha').value = '';
    }
  });

  $('changePassBtn').addEventListener('click', () => {
    $('pwForm').reset();
    $('pwAlert').innerHTML = '';
    $('pwModalOverlay').classList.add('open');
  });
  $('pwModalClose').addEventListener('click', () => $('pwModalOverlay').classList.remove('open'));
  $('pwCancelBtn').addEventListener('click', () => $('pwModalOverlay').classList.remove('open'));
  $('pwSubmitBtn').addEventListener('click', async () => {
    const currentPassword = $('pw_current').value;
    const newPassword = $('pw_new').value;
    try {
      await api('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) });
      $('pwModalOverlay').classList.remove('open');
      toast('Password updated successfully.', 'success');
    } catch (e) {
      $('pwAlert').innerHTML = `<div class="alert alert-error">${e.message}</div>`;
    }
  });

  // ---------- Device / Hard Disk cascade config (mirrors config/db.js) ----------
  const DEVICES = ['Laptop', 'PC'];
  const RAM_TYPES = ['4GB DDR3', '8GB DDR3', '4GB DDR4', '8GB DDR4'];
 const HARD_DISK_CAPACITIES = { HDD: ['500 GB', '1 TB', '2 TB'], SSD: ['250 GB', '500 GB', '1 TB', '2 TB'] };
  let resolvedSpecId = null;

  function getRamTypes(material) {
    // Derives the RAM type list dynamically from the actual specifications
    // in the database (e.g. "Laptop - 16GB DDR4" -> "16GB DDR4"), instead of
    // a hardcoded list — so any RAM type added via Manage Materials shows up
    // here automatically, and survives server restarts correctly.
    const types = new Set();
    material.specifications.forEach(s => {
      DEVICES.forEach(d => {
        const prefix = `${d} - `;
        if (s.name.startsWith(prefix)) types.add(s.name.slice(prefix.length));
      });
    });
    return Array.from(types);
  }

  async function loadMaterials() {
    state.materials = await api('/api/materials');
    const sel = $('f_material');
    sel.innerHTML = '<option value="">Select material</option>' +
      state.materials.map(m => `<option value="${m.id}">${m.name}</option>`).join('');
  }

  function resetCascadeFields() {
    $('f_device').value = '';
    $('f_storage_type').value = '';
    $('f_capacity').innerHTML = '<option value="">Select capacity</option>';
    resolvedSpecId = null;
  }

  $('f_material').addEventListener('change', () => {
    const materialId = parseInt($('f_material').value, 10);
    const specSel = $('f_specification');
    const material = state.materials.find(m => m.id === materialId);
    resetCascadeFields();
    hideStockBoxes();

    $('deviceGroup').classList.add('hidden');
    $('storageTypeGroup').classList.add('hidden');
    $('capacityGroup').classList.add('hidden');
    $('specificationGroup').classList.remove('hidden');

    if (!material) {
      specSel.innerHTML = '<option value="">Select material first</option>';
      specSel.disabled = true;
      return;
    }

    if (material.name === 'RAM') {
      $('deviceGroup').classList.remove('hidden');
      specSel.disabled = false;
      specSel.innerHTML = '<option value="">Select RAM type</option>' +
        getRamTypes(material).map(t => `<option value="${t}">${t}</option>`).join('');
    } else if (material.name === 'Internal Hard Disk') {
      $('deviceGroup').classList.remove('hidden');
      $('specificationGroup').classList.add('hidden');
      specSel.innerHTML = '';
      specSel.disabled = true;
    } else {
      specSel.disabled = false;
      specSel.innerHTML = '<option value="">Select specification</option>' +
        material.specifications.map(s => `<option value="${s.id}">${s.name}</option>`).join('');
    }
  });

  async function tryResolveCascadeAndLoadStock() {
    const materialId = parseInt($('f_material').value, 10);
    const material = state.materials.find(m => m.id === materialId);
    if (!material) return;

    let composedName = null;

    if (material.name === 'RAM') {
      const device = $('f_device').value;
      const ramType = $('f_specification').value;
      if (device && ramType) composedName = `${device} - ${ramType}`;
   } else if (material.name === 'Internal Hard Disk') {
      const device = $('f_device').value;
      const storageType = $('f_storage_type').value;
      const capacity = $('f_capacity').value;
      if (device && storageType && capacity) {
        composedName = `${device} - ${storageType} - ${capacity}`;
      }
    }
    if (!composedName) { resolvedSpecId = null; hideStockBoxes(); return; }

    const match = material.specifications.find(s => s.name === composedName);
    if (!match) { resolvedSpecId = null; hideStockBoxes(); return; }

    resolvedSpecId = match.id;
    const stock = await api(`/api/materials/${materialId}/specifications/${match.id}/stock`);
    applyStockToForm(stock);
  }

  function applyStockToForm(stock) {
    if (!stock.initialized) {
      $('openingStockBox').classList.remove('hidden');
      $('openingStockGroup').classList.remove('hidden');
      $('currentStockBox').classList.add('hidden');
      $('availablePreviewGroup').classList.add('hidden');
    } else {
      $('openingStockBox').classList.add('hidden');
      $('openingStockGroup').classList.add('hidden');
      $('currentStockBox').classList.remove('hidden');
      $('currentStockValue').textContent = stock.current_stock;
      $('availablePreviewGroup').classList.remove('hidden');
      $('f_available_preview').value = stock.current_stock;
    }
    updatePreview(stock);
  }

  $('f_specification').addEventListener('change', async () => {
    const materialId = parseInt($('f_material').value, 10);
    const material = state.materials.find(m => m.id === materialId);
    if (!material) return;

    if (material.name === 'RAM') {
      await tryResolveCascadeAndLoadStock();
      return;
    }
    if (material.name === 'Internal Hard Disk') return;

    const specId = $('f_specification').value;
    if (!materialId || !specId) { resolvedSpecId = null; hideStockBoxes(); return; }
    resolvedSpecId = specId;
    const stock = await api(`/api/materials/${materialId}/specifications/${specId}/stock`);
    applyStockToForm(stock);
  });

 $('f_device').addEventListener('change', () => {
    const materialId = parseInt($('f_material').value, 10);
    const material = state.materials.find(m => m.id === materialId);
    if (material && material.name === 'Internal Hard Disk') {
      $('f_storage_type').value = '';
      $('f_capacity').innerHTML = '<option value="">Select capacity</option>';
      $('storageTypeGroup').classList.toggle('hidden', !$('f_device').value);
      $('capacityGroup').classList.add('hidden');
      resolvedSpecId = null;
      hideStockBoxes();
      return;
    }
    tryResolveCascadeAndLoadStock();
  });

  $('f_storage_type').addEventListener('change', () => {
    const storageType = $('f_storage_type').value;
    resolvedSpecId = null;
    hideStockBoxes();
    if (!storageType) { $('capacityGroup').classList.add('hidden'); return; }
    const capacities = HARD_DISK_CAPACITIES[storageType] || [];
    $('f_capacity').innerHTML = '<option value="">Select capacity</option>' +
      capacities.map(c => `<option value="${c}">${c}</option>`).join('');
    $('capacityGroup').classList.remove('hidden');
  });

  $('f_capacity').addEventListener('change', tryResolveCascadeAndLoadStock);

  function hideStockBoxes() {
    $('openingStockBox').classList.add('hidden');
    $('openingStockGroup').classList.add('hidden');
    $('currentStockBox').classList.add('hidden');
    $('availablePreviewGroup').classList.add('hidden');
    $('f_balance_preview').value = '';
  }

  let currentStockRef = null;
  function updatePreview(stock) {
    currentStockRef = stock;
    recomputePreview();
  }
  function recomputePreview() {
    const issued = parseInt($('f_issued_qty').value, 10) || 0;
    let available;
    if (currentStockRef && !currentStockRef.initialized) {
      available = parseInt($('f_opening_stock').value, 10) || 0;
    } else if (currentStockRef) {
      available = currentStockRef.current_stock || 0 ;
      $('f_available_preview').value = available;
    }
    $('f_balance_preview').value = (available !== undefined) ? Math.max(available - issued, available - issued) : '';
  }
  ['f_opening_stock','f_issued_qty'].forEach(id => {
    $(id).addEventListener('input', recomputePreview);
  });

  async function openAddModal() {
    await loadMaterials();
    state.editingId = null;
    $('entryModalTitle').textContent = 'Add New Entry';
    $('entryForm').reset();
    $('entryId').value = '';
    $('f_material').value = '';
    $('f_specification').innerHTML = '<option value="">Select material first</option>';
    $('f_specification').disabled = true;
    $('f_specification').classList.remove('hidden');
    $('specificationGroup').classList.remove('hidden');
    $('deviceGroup').classList.add('hidden');
    $('storageTypeGroup').classList.add('hidden');
    $('capacityGroup').classList.add('hidden');
    resetCascadeFields();
    $('f_date').value = new Date().toISOString().slice(0, 10);
    hideStockBoxes();
    $('entryFormAlert').innerHTML = '';
    $('entryModalOverlay').classList.add('open');
  }

  async function openEditModal(entry) {
    state.editingId = entry.id;
    $('entryModalTitle').textContent = `Edit Entry #${entry.id}`;
    $('entryFormAlert').innerHTML = '';
    $('entryId').value = entry.id;
    $('f_date').value = entry.date_of_issue;
    $('f_functional_head').value = entry.functional_head;
    $('f_officer_details').value = entry.officer_details;
    $('f_room_number').value = entry.room_number || '';
    $('f_extension').value = entry.extension || '';

    $('f_material').value = entry.material_id;
    $('f_material').disabled = true;
    const material = state.materials.find(m => m.id === entry.material_id);
    resolvedSpecId = entry.specification_id;

    $('deviceGroup').classList.add('hidden');
    $('storageTypeGroup').classList.add('hidden');
    $('capacityGroup').classList.add('hidden');
    $('specificationGroup').classList.remove('hidden');

    if (material && material.name === 'RAM') {
      const [device, ...rest] = entry.specification_name.split(' - ');
      $('deviceGroup').classList.remove('hidden');
      $('f_device').innerHTML = '<option value="Laptop">Laptop</option><option value="PC">PC</option>';
      $('f_device').value = device;
      $('f_device').disabled = true;
      $('f_specification').innerHTML = getRamTypes(material).map(t => `<option value="${t}">${t}</option>`).join('');
      $('f_specification').value = rest.join(' - ');
      $('f_specification').disabled = true;
    } else if (material && material.name === 'Internal Hard Disk') {
      // Most entries have a 3-part name ("Device - StorageType - Capacity").
      // Entries created before the Hard Disk Type field was removed may
      // still have the old 4-part name ("Device - Internal/External Hard
      // Disk - StorageType - Capacity") — handle both without breaking.
      const parts = entry.specification_name.split(' - ');
      const device = parts[0];
      const storageType = parts.length === 4 ? parts[2] : parts[1];
      const capacity = parts.length === 4 ? parts[3] : parts[2];
      $('specificationGroup').classList.add('hidden');
      $('deviceGroup').classList.remove('hidden');
      $('storageTypeGroup').classList.remove('hidden');
      $('capacityGroup').classList.remove('hidden');
      $('f_device').innerHTML = '<option value="Laptop">Laptop</option><option value="PC">PC</option>';
      $('f_device').value = device;
      $('f_device').disabled = true;
      $('f_storage_type').innerHTML = `<option value="${storageType}">${storageType}</option>`;
      $('f_storage_type').value = storageType;
      $('f_storage_type').disabled = true;
      $('f_capacity').innerHTML = `<option value="${capacity}">${capacity}</option>`;
      $('f_capacity').value = capacity;
      $('f_capacity').disabled = true;
    } else {
      $('f_specification').innerHTML = (material ? material.specifications : [])
        .map(s => `<option value="${s.id}">${s.name}</option>`).join('');
      $('f_specification').value = entry.specification_id;
      $('f_specification').disabled = true;
    }

    $('openingStockBox').classList.add('hidden');
    $('openingStockGroup').classList.add('hidden');
    $('currentStockBox').classList.add('hidden');
    $('availablePreviewGroup').classList.remove('hidden');
    $('f_available_preview').value = entry.available_qty;
    $('f_issued_qty').value = entry.issued_qty;
    $('f_balance_preview').value = entry.balance;
    $('f_remarks').value = entry.remarks || '';

    currentStockRef = { initialized: true, current_stock: entry.available_qty };
    $('entryModalOverlay').classList.add('open');
  }

  function closeEntryModal() {
    $('entryModalOverlay').classList.remove('open');
    $('f_material').disabled = false;
    $('f_specification').disabled = false;
    $('f_device').disabled = false;
    $('f_storage_type').disabled = false;
    $('f_capacity').disabled = false;
  }
  $('entryModalClose').addEventListener('click', closeEntryModal);
  $('entryCancelBtn').addEventListener('click', closeEntryModal);
  $('addEntryBtn').addEventListener('click', openAddModal);
  $('addEntryBtn2').addEventListener('click', openAddModal);

  $('entrySaveBtn').addEventListener('click', async () => {
    const materialId = parseInt($('f_material').value, 10);
    const material = state.materials.find(m => m.id === materialId);
    const isDeviceMaterial = material && (material.name === 'RAM' || material.name === 'Internal Hard Disk');
    const specification_id = isDeviceMaterial ? resolvedSpecId : $('f_specification').value;

    const payload = {
      date_of_issue: $('f_date').value,
      functional_head: $('f_functional_head').value.trim(),
      officer_details: $('f_officer_details').value.trim(),
      room_number: $('f_room_number').value.trim(),
      extension: $('f_extension').value.trim(),
      material_id: $('f_material').value,
      specification_id,
      device: isDeviceMaterial ? $('f_device').value : '',
      opening_stock: $('f_opening_stock').value,
      issued_qty: $('f_issued_qty').value,
      remarks: $('f_remarks').value.trim()
    };
    if (!payload.date_of_issue || !payload.functional_head || !payload.officer_details ||
        !payload.material_id || !payload.specification_id || payload.issued_qty === '') {
      $('entryFormAlert').innerHTML = `<div class="alert alert-error">Please fill in all required fields (including Device / Type selections).</div>`;
      return;
    }
    try {
      if (state.editingId) {
        await api(`/api/entries/${state.editingId}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('Entry updated.', 'success');
      } else {
        await api('/api/entries', { method: 'POST', body: JSON.stringify(payload) });
        toast('Entry added.', 'success');
      }
      closeEntryModal();
      await loadMaterials();
      await loadEntries();
      await loadStats();
    } catch (e) {
      $('entryFormAlert').innerHTML = `<div class="alert alert-error">${e.message}</div>`;
    }
  });

  function openDeleteModal(id) {
    state.deletingId = id;
    $('deleteModalOverlay').classList.add('open');
  }
  $('deleteModalClose').addEventListener('click', () => $('deleteModalOverlay').classList.remove('open'));
  $('deleteCancelBtn').addEventListener('click', () => $('deleteModalOverlay').classList.remove('open'));
  $('deleteConfirmBtn').addEventListener('click', async () => {
    try {
      await api(`/api/entries/${state.deletingId}`, { method: 'DELETE' });
      $('deleteModalOverlay').classList.remove('open');
      toast('Entry deleted.', 'success');
      await loadMaterials();
      await loadEntries();
      await loadStats();
    } catch (e) {
      toast(e.message, 'error');
    }
  });

  async function loadEntries() {
    const params = new URLSearchParams();
    if (state.filters.from) params.set('from', state.filters.from);
    if (state.filters.to) params.set('to', state.filters.to);
    if (state.filters.q) params.set('q', state.filters.q);
    state.entries = await api(`/api/entries?${params.toString()}`);
    renderEntries();
  }

  function rowHtml(entry, sl) {
    const balanceBadgeClass = entry.balance <= 2 ? 'badge-balance-low' : 'badge-balance-ok';
    const actions = state.isAdmin ? `
      <div class="actions-cell">
        <button class="btn btn-outline btn-sm edit-btn" data-id="${entry.id}">Edit</button>
        <button class="btn btn-danger-outline btn-sm del-btn" data-id="${entry.id}">Delete</button>
      </div>` : '';
    return `
      <tr>
        <td>${sl}</td>
        <td>${fmtDate(entry.date_of_issue)}</td>
        <td>${escapeHtml(entry.functional_head)}</td>
        <td>${escapeHtml(entry.officer_details)}</td>
        <td>${escapeHtml(entry.room_number || '—')}</td>
        <td>${escapeHtml(entry.extension || '—')}</td>
        <td>${escapeHtml(entry.material_name)}</td>
        <td>${escapeHtml(entry.specification_name)}</td>
        <td>${entry.available_qty}</td>
        <td>${entry.issued_qty}</td>
        <td><span class="badge ${balanceBadgeClass}">${entry.balance}</span></td>
        <td>${escapeHtml(entry.remarks || '—')}</td>
        <td>${actions}</td>
      </tr>`;
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function renderEntries() {
    const bodies = [$('registerBody'), $('registerBody2')];
    const emptyEls = [$('emptyState'), $('emptyState2')];
    bodies.forEach((body, idx) => {
      if (state.entries.length === 0) {
        body.innerHTML = '';
        emptyEls[idx].classList.remove('hidden');
      } else {
        emptyEls[idx].classList.add('hidden');
        body.innerHTML = state.entries.map((e, i) => rowHtml(e, state.entries.length - i)).join('');
      }
    });
    qsAll('.edit-btn').forEach(btn => btn.addEventListener('click', () => {
      const entry = state.entries.find(e => e.id === parseInt(btn.dataset.id, 10));
      if (entry) openEditModal(entry);
    }));
    qsAll('.del-btn').forEach(btn => btn.addEventListener('click', () => openDeleteModal(parseInt(btn.dataset.id, 10))));
  }

  async function loadStats() {
    const stats = await api('/api/entries/stats');
    $('statTotal').textContent = stats.total;
    $('statMonth').textContent = stats.thisMonth;
  }

 function renderStockSummary() {
    const grid = $('stockSummaryGrid');
    let html = '';
    state.materials.forEach(m => {
      m.specifications.forEach(s => {
        const low = s.current_stock <= 2;
        let stockBtns = '';
        if (state.isAdmin && state.role === 'full') {
          stockBtns = `
            <div style="display:flex;gap:8px;margin-top:10px;">
              <button class="btn btn-outline btn-sm restock-btn" data-material-id="${m.id}" data-spec-id="${s.id}" data-material-name="${escapeHtml(m.name)}" data-spec-name="${escapeHtml(s.name)}" data-current="${s.current_stock}" style="flex:1;">+ Add Stock</button>
              <button class="btn btn-danger-outline btn-sm reduce-btn" data-material-id="${m.id}" data-spec-id="${s.id}" data-material-name="${escapeHtml(m.name)}" data-spec-name="${escapeHtml(s.name)}" data-current="${s.current_stock}" style="flex:1;" ${s.current_stock > 0 ? '' : 'disabled'}>&minus; Reduce</button>
            </div>`;
        }
        html += `
          <div class="stat-card">
            <div class="stat-label" style="margin-bottom:6px;">${escapeHtml(m.name)}</div>
            <div style="font-size:13px;font-weight:600;color:var(--teal-900);margin-bottom:8px;">${escapeHtml(s.name)}</div>
            <div class="stat-num" style="font-size:24px;${low ? 'color:var(--danger)' : ''}">${s.initialized ? s.current_stock : '—'}</div>
            <div class="stat-label">${s.initialized ? 'in stock' : 'not yet initialized'}</div>
            ${stockBtns}
          </div>`;
      });
    });
    grid.innerHTML = html || '<p class="form-hint">No materials configured.</p>';
    qsAll('.restock-btn').forEach(btn => btn.addEventListener('click', () => openRestockModal(btn.dataset)));
    qsAll('.reduce-btn').forEach(btn => btn.addEventListener('click', () => openReduceStockModal(btn.dataset)));
  }

  let reduceTarget = null;
  function openReduceStockModal(data) {
    reduceTarget = { materialId: data.materialId, specId: data.specId };
    $('reduceStockModalTitle').textContent = `Reduce Stock — ${data.materialName}`;
    $('reduceStockCurrentLabel').textContent = `${data.specName} — current stock: ${data.current}`;
    $('reduceStockForm').reset();
    $('reduce_quantity').max = data.current;
    $('reduceStockAlert').innerHTML = '';
    $('reduceStockModalOverlay').classList.add('open');
  }
  $('reduceStockModalClose').addEventListener('click', () => $('reduceStockModalOverlay').classList.remove('open'));
  $('reduceStockCancelBtn').addEventListener('click', () => $('reduceStockModalOverlay').classList.remove('open'));
  $('reduceStockSubmitBtn').addEventListener('click', async () => {
    const quantity = $('reduce_quantity').value;
    const note = $('reduce_note').value.trim();
    if (!quantity || parseInt(quantity, 10) <= 0) {
      $('reduceStockAlert').innerHTML = `<div class="alert alert-error">Please enter a quantity greater than 0.</div>`;
      return;
    }
    try {
      await api(`/api/materials/${reduceTarget.materialId}/specifications/${reduceTarget.specId}/reduce-stock`, {
        method: 'POST',
        body: JSON.stringify({ quantity, note })
      });
      $('reduceStockModalOverlay').classList.remove('open');
      toast('Stock reduced successfully.', 'success');
      await loadMaterials();
      renderStockSummary();
    } catch (e) {
      $('reduceStockAlert').innerHTML = `<div class="alert alert-error">${e.message}</div>`;
    }
  });

  // ---------- Manage Materials & Specifications (Reports tab) ----------
  function renderMaterialsManagement() {
    const panel = $('manageMaterialsPanel');
    if (!state.isAdmin) { panel.classList.add('hidden'); return; }
    panel.classList.remove('hidden');

    const canDelete = state.role === 'full';
    const list = $('manageMaterialsList');
    list.innerHTML = state.materials.map(m => `
      <div class="stock-info-box" style="flex-direction:column;align-items:stretch;gap:10px;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <b style="font-size:14px;">${escapeHtml(m.name)}</b>
          <div style="display:flex;gap:8px;">
            <button class="btn btn-outline btn-sm add-spec-btn" data-material-id="${m.id}" data-material-name="${escapeHtml(m.name)}">+ Add Specification</button>
            ${canDelete ? `<button class="btn btn-danger-outline btn-sm del-material-btn" data-material-id="${m.id}" data-material-name="${escapeHtml(m.name)}">Delete Material</button>` : ''}
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          ${m.specifications.map(s => `
            <span style="display:inline-flex;align-items:center;gap:6px;background:#fff;border:1px solid var(--border);border-radius:20px;padding:4px 6px 4px 12px;font-size:12.5px;">
              ${escapeHtml(s.name)}
              ${canDelete ? `<button class="btn btn-danger-outline btn-sm del-spec-btn" data-material-id="${m.id}" data-spec-id="${s.id}" data-spec-name="${escapeHtml(s.name)}" style="padding:2px 8px;border-radius:50%;line-height:1;">&times;</button>` : ''}
            </span>`).join('') || '<span class="form-hint">No specifications yet.</span>'}
        </div>
      </div>
    `).join('') || '<p class="form-hint">No materials configured.</p>';

    qsAll('.add-spec-btn').forEach(btn => btn.addEventListener('click', () => openAddSpecModal(btn.dataset)));
    qsAll('.del-material-btn').forEach(btn => btn.addEventListener('click', () => openManageDeleteModal({
      title: 'Delete Material',
      text: `Delete "${btn.dataset.materialName}" and all its specifications? This is only possible if no register entries reference it.`,
      onConfirm: async () => {
        await api(`/api/materials/${btn.dataset.materialId}`, { method: 'DELETE' });
      }
    })));
    qsAll('.del-spec-btn').forEach(btn => btn.addEventListener('click', () => openManageDeleteModal({
      title: 'Delete Specification',
      text: `Delete specification "${btn.dataset.specName}"? This is only possible if no register entries reference it.`,
      onConfirm: async () => {
        await api(`/api/materials/${btn.dataset.materialId}/specifications/${btn.dataset.specId}`, { method: 'DELETE' });
      }
    })));
  }

  $('addMaterialBtn').addEventListener('click', () => {
    $('addMaterialForm').reset();
    $('addMaterialAlert').innerHTML = '';
    $('addMaterialModalOverlay').classList.add('open');
  });
  $('addMaterialModalClose').addEventListener('click', () => $('addMaterialModalOverlay').classList.remove('open'));
  $('addMaterialCancelBtn').addEventListener('click', () => $('addMaterialModalOverlay').classList.remove('open'));
  $('addMaterialSubmitBtn').addEventListener('click', async () => {
    const name = $('am_name').value.trim();
    if (!name) {
      $('addMaterialAlert').innerHTML = `<div class="alert alert-error">Please enter a material name.</div>`;
      return;
    }
    try {
      await api('/api/materials', { method: 'POST', body: JSON.stringify({ name }) });
      $('addMaterialModalOverlay').classList.remove('open');
      toast('Material added.', 'success');
      await loadMaterials();
      renderMaterialsManagement();
      renderStockSummary();
    } catch (e) {
      $('addMaterialAlert').innerHTML = `<div class="alert alert-error">${e.message}</div>`;
    }
  });

  let addSpecTarget = null;
  function openAddSpecModal(data) {
    addSpecTarget = { materialId: data.materialId, materialName: data.materialName };
    $('addSpecModalTitle').textContent = `Add Specification — ${data.materialName}`;
    $('addSpecForm').reset();
    $('addSpecAlert').innerHTML = '';
    const nameLabel = $('addSpecForm').querySelector('label');
    const nameInput = $('as_name');
    const deviceGroup = $('as_deviceGroup');
    if (data.materialName === 'RAM') {
      nameLabel.textContent = 'RAM Type *';
      nameInput.placeholder = 'e.g. 16GB DDR4';
      deviceGroup.classList.remove('hidden');
      $('as_device_laptop').checked = true;
      $('as_device_pc').checked = true;
    } else {
      nameLabel.textContent = 'Specification Name *';
      nameInput.placeholder = 'e.g. 12V 7Ah';
      deviceGroup.classList.add('hidden');
    }
    $('addSpecModalOverlay').classList.add('open');
  }
  $('addSpecModalClose').addEventListener('click', () => $('addSpecModalOverlay').classList.remove('open'));
  $('addSpecCancelBtn').addEventListener('click', () => $('addSpecModalOverlay').classList.remove('open'));
  $('addSpecSubmitBtn').addEventListener('click', async () => {
    const name = $('as_name').value.trim();
    if (!name) {
      $('addSpecAlert').innerHTML = `<div class="alert alert-error">Please enter a ${addSpecTarget.materialName === 'RAM' ? 'RAM type' : 'specification name'}.</div>`;
      return;
    }
    try {
      if (addSpecTarget.materialName === 'RAM') {
        const devices = [];
        if ($('as_device_laptop').checked) devices.push('Laptop');
        if ($('as_device_pc').checked) devices.push('PC');
        if (devices.length === 0) {
          $('addSpecAlert').innerHTML = `<div class="alert alert-error">Please select at least one device (Laptop or PC).</div>`;
          return;
        }
        // RAM specifications are tracked per device so each combination has
        // its own independent stock — create one for each selected device.
        const results = await Promise.allSettled(
          devices.map(device => api(`/api/materials/${addSpecTarget.materialId}/specifications`, {
            method: 'POST',
            body: JSON.stringify({ name: `${device} - ${name}` })
          }))
        );
        const allFailed = results.every(r => r.status === 'rejected');
        if (allFailed) throw new Error(results[0].reason.message);
      } else {
        await api(`/api/materials/${addSpecTarget.materialId}/specifications`, { method: 'POST', body: JSON.stringify({ name }) });
      }
      $('addSpecModalOverlay').classList.remove('open');
      toast('Specification added.', 'success');
      await loadMaterials();
      renderMaterialsManagement();
      renderStockSummary();
    } catch (e) {
      $('addSpecAlert').innerHTML = `<div class="alert alert-error">${e.message}</div>`;
    }
  });

  let manageDeleteAction = null;
  function openManageDeleteModal({ title, text, onConfirm }) {
    manageDeleteAction = onConfirm;
    $('manageDeleteModalTitle').textContent = title;
    $('manageDeleteModalText').textContent = text;
    $('manageDeleteModalOverlay').classList.add('open');
  }
  $('manageDeleteModalClose').addEventListener('click', () => $('manageDeleteModalOverlay').classList.remove('open'));
  $('manageDeleteCancelBtn').addEventListener('click', () => $('manageDeleteModalOverlay').classList.remove('open'));
  $('manageDeleteConfirmBtn').addEventListener('click', async () => {
    try {
      await manageDeleteAction();
      $('manageDeleteModalOverlay').classList.remove('open');
      toast('Deleted successfully.', 'success');
      await loadMaterials();
      renderMaterialsManagement();
      renderStockSummary();
    } catch (e) {
      toast(e.message, 'error');
    }
  });

  let restockTarget = null;
  function openRestockModal(data) {
    restockTarget = { materialId: data.materialId, specId: data.specId };
    $('restockModalTitle').textContent = `Add Stock — ${data.materialName}`;
    $('restockCurrentLabel').textContent = `${data.specName} — current stock: ${data.current}`;
    $('restockForm').reset();
    $('restockAlert').innerHTML = '';
    $('restockModalOverlay').classList.add('open');
  }
  $('restockModalClose').addEventListener('click', () => $('restockModalOverlay').classList.remove('open'));
  $('restockCancelBtn').addEventListener('click', () => $('restockModalOverlay').classList.remove('open'));
  $('restockSubmitBtn').addEventListener('click', async () => {
    const quantity = $('restock_quantity').value;
    const note = $('restock_note').value.trim();
    if (!quantity || parseInt(quantity, 10) <= 0) {
      $('restockAlert').innerHTML = `<div class="alert alert-error">Please enter a quantity greater than 0.</div>`;
      return;
    }
    try {
      await api(`/api/materials/${restockTarget.materialId}/specifications/${restockTarget.specId}/restock`, {
        method: 'POST',
        body: JSON.stringify({ quantity, note })
      });
      $('restockModalOverlay').classList.remove('open');
      toast('Stock added successfully.', 'success');
      await loadMaterials();
      renderStockSummary();
    } catch (e) {
      $('restockAlert').innerHTML = `<div class="alert alert-error">${e.message}</div>`;
    }
  });

  function bindFilterPair(fromId, toId, searchId, searchBtnId, resetBtnId) {
    $(searchBtnId).addEventListener('click', async () => {
      state.filters.from = $(fromId).value;
      state.filters.to = $(toId).value;
      state.filters.q = $(searchId).value.trim();
      syncFilterInputs();
      await loadEntries();
    });
    $(resetBtnId).addEventListener('click', async () => {
      state.filters = { from: '', to: '', q: '' };
      syncFilterInputs();
      await loadEntries();
    });
  }
  function syncFilterInputs() {
    $('filterFrom').value = state.filters.from; $('filterFrom2').value = state.filters.from;
    $('filterTo').value = state.filters.to; $('filterTo2').value = state.filters.to;
    $('filterSearch').value = state.filters.q; $('filterSearch2').value = state.filters.q;
  }
  bindFilterPair('filterFrom', 'filterTo', 'filterSearch', 'searchBtn', 'resetBtn');
  bindFilterPair('filterFrom2', 'filterTo2', 'filterSearch2', 'searchBtn2', 'resetBtn2');

  function buildExportUrl(type) {
    const params = new URLSearchParams();
    if (state.filters.from) params.set('from', state.filters.from);
    if (state.filters.to) params.set('to', state.filters.to);
    return `/api/export/${type}?${params.toString()}`;
  }
  $('exportPdfBtn').addEventListener('click', () => window.open(buildExportUrl('pdf'), '_blank'));
  $('exportExcelBtn').addEventListener('click', () => window.open(buildExportUrl('excel'), '_blank'));
  $('stockExportPdfBtn').addEventListener('click', () => window.open('/api/export/stock-pdf', '_blank'));
  $('stockExportExcelBtn').addEventListener('click', () => window.open('/api/export/stock-excel', '_blank'));

  async function init() {
    await refreshSession();
    await loadMaterials();
    await loadEntries();
    await loadStats();
  }
  init();
})();