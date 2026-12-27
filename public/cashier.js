/* ==========================================================================
   MELOPHIA Loyalty Card — Admin / Kasir Frontend
   ========================================================================== */

(function () {
  'use strict';

  const MIN_PURCHASE = 15000;
  let adminUser = null;
  let overviewData = null;
  let selectedMemberId = null;
  let searchTimer = null;
  let toastTimer = null;

  async function api(url, options = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Terjadi kesalahan.');
    return data;
  }

  function formatRupiah(num) {
    return 'Rp ' + Number(num || 0).toLocaleString('id-ID');
  }

  function formatPhoneDisplay(phone) {
    const clean = String(phone || '').replace(/\D/g, '');
    if (clean.length <= 4) return '+62 ' + clean;
    return '+62 ' + clean.replace(/(\d{3})(\d{4})(\d+)/, '$1-$2-$3');
  }

  function formatDate(ts) {
    return new Date(ts).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3400);
  }

  function renderAuthVisibility() {
    const loginScreen = document.getElementById('admin-login-screen');
    const mainScreen = document.getElementById('admin-main-screen');
    if (!adminUser) {
      loginScreen.classList.remove('hidden');
      mainScreen.classList.add('hidden');
    } else {
      loginScreen.classList.add('hidden');
      mainScreen.classList.remove('hidden');
    }
  }

  async function loadOverview(query = '') {
    try {
      const qs = query ? `?q=${encodeURIComponent(query)}` : '';
      overviewData = await api('/api/admin/overview' + qs);
      renderOverview();
    } catch (err) {
      if (err.message.toLowerCase().includes('akses')) {
        adminUser = null;
        renderAuthVisibility();
      } else {
        showToast(err.message);
      }
    }
  }

  function renderOverview() {
    if (!overviewData) return;

    const { stats, members, recentTx, recentCodes } = overviewData;
    document.getElementById('adm-stat-members').textContent = stats.totalMembers;
    document.getElementById('adm-stat-stamps').textContent = stats.totalStamps;
    document.getElementById('adm-stat-active-v').textContent = stats.activeVouchers;
    document.getElementById('adm-stat-used-v').textContent = stats.redeemedVouchers;

    // Member list
    const listEl = document.getElementById('adm-member-list');
    listEl.innerHTML = '';

    if (members.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          Belum ada member ditemukan. Ajak pelanggan daftar di halaman utama!
        </div>
      `;
    } else {
      members.forEach((m) => {
        const el = document.createElement('div');
        el.className = 'member-item' + (m.id === selectedMemberId ? ' selected' : '');
        const vBadge = m.activeVouchers.length > 0 ? ` • 🎁 ${m.activeVouchers.length} Voucher` : '';
        el.innerHTML = `
          <div>
            <strong>${m.name}</strong>
            <span>${m.memberCode} • ${formatPhoneDisplay(m.phone)}${vBadge}</span>
          </div>
          <span class="member-stamp-pill">${m.stamps} / 10</span>
        `;
        el.addEventListener('click', () => {
          selectedMemberId = m.id;
          renderOverview();
          updateCalcPreview();
        });
        listEl.appendChild(el);
      });
    }

    // Selected member box & vouchers
    const selected = members.find((m) => m.id === selectedMemberId) || null;
    const emptyBox = document.getElementById('selected-member-empty');
    const selBox = document.getElementById('selected-member-box');
    const selVWrap = document.getElementById('sel-member-vouchers-wrap');
    const selVList = document.getElementById('sel-member-vouchers');

    if (selected) {
      emptyBox.classList.add('hidden');
      selBox.classList.remove('hidden');
      document.getElementById('sel-member-name').textContent = selected.name;
      document.getElementById('sel-member-meta').textContent =
        `${selected.memberCode} • ${formatPhoneDisplay(selected.phone)}`;
      document.getElementById('sel-member-stamps').textContent = `${selected.stamps} / 10 Stamp`;

      if (selected.activeVouchers.length > 0) {
        selVWrap.classList.remove('hidden');
        selVList.innerHTML = '';
        selected.activeVouchers.forEach((v) => {
          const card = document.createElement('div');
          card.className = 'voucher-card';
          card.innerHTML = `
            <div class="voucher-info">
              <strong>${v.title}</strong>
              <span class="voucher-meta">Kode: ${v.code}</span>
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-quick-redeem="${v.code}">Tukar</button>
          `;
          selVList.appendChild(card);
        });
      } else {
        selVWrap.classList.add('hidden');
      }
    } else {
      emptyBox.classList.remove('hidden');
      selBox.classList.add('hidden');
      selVWrap.classList.add('hidden');
    }

    // Recent claim codes
    const codesEl = document.getElementById('adm-recent-codes');
    codesEl.innerHTML = '';
    recentCodes.forEach((c) => {
      const row = document.createElement('div');
      row.className = 'code-chip-row';
      row.innerHTML = `
        <div>
          <strong>${c.code}</strong>
          <div style="font-size:11.5px; color: var(--text-muted);">
            ${formatRupiah(c.amount)} (+${c.stamps} Stamp)
          </div>
        </div>
        <span class="status-chip ${c.used ? 'locked' : 'unlocked'}">
          ${c.used ? 'Terpakai' : 'Aktif'}
        </span>
      `;
      codesEl.appendChild(row);
    });

    // Recent store history
    const histEl = document.getElementById('adm-history-list');
    histEl.innerHTML = '';
    if (recentTx.length === 0) {
      histEl.innerHTML = '<div class="empty-state">Belum ada transaksi tercatat.</div>';
    } else {
      recentTx.forEach((tx) => {
        const delta =
          tx.type === 'stamp'
            ? `+${tx.stamps_delta} Stamp`
            : tx.type === 'reward'
              ? '🎁 Hadiah'
              : 'Ditukar';
        const row = document.createElement('div');
        row.className = 'history-item';
        row.innerHTML = `
          <div class="history-left">
            <strong>${tx.member_name} (${tx.member_code})</strong>
            <span>${tx.title} • ${tx.detail} • ${formatDate(tx.created_at)}</span>
          </div>
          <span class="history-delta ${tx.type === 'stamp' ? 'plus' : 'reward'}">${delta}</span>
        `;
        histEl.appendChild(row);
      });
    }

    updateCalcPreview();
  }

  function updateCalcPreview() {
    const amount = Number(document.getElementById('adm-tx-amount').value || 0);
    const allowMultiple = document.getElementById('adm-toggle-multiple').checked;
    const preview = document.getElementById('adm-calc-preview');
    const btn = document.getElementById('btn-adm-give-stamp');

    if (!selectedMemberId) {
      preview.className = 'calc-preview';
      preview.innerHTML = 'Pilih member terlebih dahulu dari daftar di bawah.';
      btn.disabled = true;
      return;
    }

    if (!amount) {
      preview.className = 'calc-preview';
      preview.innerHTML = `Masukkan nominal minimal <strong>${formatRupiah(MIN_PURCHASE)}</strong>.`;
      btn.disabled = true;
      return;
    }

    if (amount < MIN_PURCHASE) {
      const kurang = MIN_PURCHASE - amount;
      preview.className = 'calc-preview invalid';
      preview.innerHTML = `Belum memenuhi syarat! Kurang <strong>${formatRupiah(kurang)}</strong> lagi untuk mencapai minimal ${formatRupiah(MIN_PURCHASE)}.`;
      btn.disabled = true;
      return;
    }

    const stamps = allowMultiple ? Math.floor(amount / MIN_PURCHASE) : 1;
    preview.className = 'calc-preview valid';
    preview.innerHTML = `Valid! Member akan menerima <strong>+${stamps} Stamp</strong> untuk transaksi ${formatRupiah(amount)}.`;
    btn.disabled = false;
  }

  async function redeemVoucherCode(code) {
    try {
      const res = await api('/api/admin/redeem-voucher', {
        method: 'POST',
        body: JSON.stringify({ code })
      });
      showToast(`Voucher ${res.voucher.code} (${res.voucher.title}) berhasil ditukarkan!`);
      document.getElementById('adm-voucher-code').value = '';
      await loadOverview(document.getElementById('adm-search-member').value.trim());
    } catch (err) {
      showToast(err.message);
    }
  }

  function bindEvents() {
    // Admin login
    document.getElementById('admin-login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = document.getElementById('admin-username').value.trim();
      const password = document.getElementById('admin-password').value;
      try {
        const res = await api('/api/admin/login', {
          method: 'POST',
          body: JSON.stringify({ username, password })
        });
        adminUser = res.admin;
        renderAuthVisibility();
        await loadOverview();
        window.scrollTo(0, 0);
        showToast('Berhasil masuk Mode Admin / Kasir.');
      } catch (err) {
        showToast(err.message);
      }
    });

    // Logout & Refresh
    document.getElementById('btn-admin-logout').addEventListener('click', async () => {
      await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
      adminUser = null;
      selectedMemberId = null;
      renderAuthVisibility();
    });

    document.getElementById('btn-admin-refresh').addEventListener('click', async () => {
      await loadOverview(document.getElementById('adm-search-member').value.trim());
      showToast('Data kasir diperbarui.');
    });

    // Tabs
    document.querySelectorAll('.admin-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.admTab;
        document.querySelectorAll('.admin-tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === target));
      });
    });

    // Quick amounts
    document.querySelectorAll('[data-adm-amount]').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.getElementById('adm-tx-amount').value = chip.dataset.admAmount;
        updateCalcPreview();
      });
    });

    document.getElementById('adm-tx-amount').addEventListener('input', updateCalcPreview);
    document.getElementById('adm-toggle-multiple').addEventListener('change', updateCalcPreview);

    // Search members
    document.getElementById('adm-search-member').addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => loadOverview(e.target.value.trim()), 250);
    });

    // Give Stamp submit
    document.getElementById('admin-stamp-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const amount = Number(document.getElementById('adm-tx-amount').value || 0);
      const allowMultiple = document.getElementById('adm-toggle-multiple').checked;
      try {
        const res = await api('/api/admin/give-stamp', {
          method: 'POST',
          body: JSON.stringify({ memberId: selectedMemberId, amount, allowMultiple })
        });
        document.getElementById('adm-tx-amount').value = '';
        await loadOverview(document.getElementById('adm-search-member').value.trim());
        if (res.unlockedRewards && res.unlockedRewards.length > 0) {
          showToast(`+${res.stampsAdded} Stamp ditambahkan! Hadiah terbuka: ${res.unlockedRewards[0].title}`);
        } else {
          showToast(`+${res.stampsAdded} Stamp berhasil ditambahkan ke ${res.member.name}!`);
        }
      } catch (err) {
        showToast(err.message);
      }
    });

    // Quick initial stamps chips (Tambah Member tab)
    document.querySelectorAll('[data-init-stamps]').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.getElementById('adm-new-stamps').value = chip.dataset.initStamps;
      });
    });

    // Create Member form (Pelanggan lama / baru)
    document.getElementById('adm-create-member-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-adm-create-member');
      const name = document.getElementById('adm-new-name').value.trim();
      const phone = document.getElementById('adm-new-phone').value.trim();
      const pin = document.getElementById('adm-new-pin').value.trim();
      const initialStamps = Number(document.getElementById('adm-new-stamps').value || 0);
      const note = document.getElementById('adm-new-note').value.trim();

      btn.disabled = true;
      try {
        const res = await api('/api/admin/create-member', {
          method: 'POST',
          body: JSON.stringify({ name, phone, pin, initialStamps, note })
        });

        document.getElementById('adm-create-member-form').reset();
        document.getElementById('adm-new-stamps').value = '1';

        const resultBox = document.getElementById('adm-created-result');
        document.getElementById('adm-created-title').textContent =
          `${res.member.name} (${res.member.memberCode}) terdaftar!`;
        const rewardText =
          res.unlockedRewards && res.unlockedRewards.length > 0
            ? ` • 🎁 Voucher terbuka: ${res.unlockedRewards[0].title}`
            : '';
        document.getElementById('adm-created-detail').textContent =
          `PIN Login: ${res.pinUsed} • Stamp saat ini: ${res.member.stamps}/10${rewardText}`;
        resultBox.classList.remove('hidden');

        selectedMemberId = res.member.id;
        await loadOverview(document.getElementById('adm-search-member').value.trim());
        showToast(`Member ${res.member.name} berhasil ditambahkan (PIN: ${res.pinUsed}).`);
      } catch (err) {
        showToast(err.message);
      } finally {
        btn.disabled = false;
      }
    });

    // Quick redeem from selected member's vouchers
    document.getElementById('sel-member-vouchers').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-quick-redeem]');
      if (!btn) return;
      redeemVoucherCode(btn.dataset.quickRedeem);
    });

    // Redeem Voucher form
    document.getElementById('adm-redeem-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = document.getElementById('adm-voucher-code').value.trim().toUpperCase();
      if (code) redeemVoucherCode(code);
    });

    // Generate Claim Code form
    document.getElementById('adm-gencode-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const amount = Number(document.getElementById('adm-code-amount').value || MIN_PURCHASE);
      try {
        const res = await api('/api/admin/generate-code', {
          method: 'POST',
          body: JSON.stringify({ amount, allowMultiple: false })
        });
        showToast(`Kode klaim ${res.code} dibuat! Berikan ke pelanggan.`);
        await loadOverview(document.getElementById('adm-search-member').value.trim());
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  async function init() {
    bindEvents();
    try {
      const res = await api('/api/admin/me');
      adminUser = res.admin;
      renderAuthVisibility();
      await loadOverview();
    } catch {
      adminUser = null;
      renderAuthVisibility();
    }
  }

  init();
})();
