/* ==========================================================================
   MELOPHIA Loyalty Card — Customer Frontend (Real Backend API)
   ========================================================================== */

(function () {
  'use strict';

  const STAMPS_PER_CARD = 10;
  const MILESTONES = [
    {
      at: 5,
      shortTag: '10rb',
      title: 'Voucher Diskon Rp 10.000',
      desc: 'Potongan langsung Rp 10.000 untuk transaksi berikutnya di Melophia.'
    },
    {
      at: 10,
      shortTag: '30rb',
      title: 'Gratis 1 Produk Pilihan (Maks. Rp 30.000)',
      desc: 'Tukar dengan 1 produk pilihan favoritmu senilai maksimal Rp 30.000.'
    }
  ];

  let currentMember = null;
  let pendingPhone = '';
  let toastTimer = null;

  // -------------------- API HELPER --------------------
  async function api(url, options = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Terjadi kesalahan. Coba lagi.');
    }
    return data;
  }

  // -------------------- FORMATTERS --------------------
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
      year: 'numeric',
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

  function launchConfetti() {
    const layer = document.getElementById('confetti-layer');
    const colors = ['#FF3E9D', '#FF69B4', '#FF8DC7', '#FFB8DC', '#4A1230'];
    for (let i = 0; i < 32; i++) {
      const piece = document.createElement('span');
      piece.className = 'confetti-piece';
      piece.style.left = Math.random() * 100 + '%';
      piece.style.top = '-12px';
      piece.style.background = colors[i % colors.length];
      piece.style.animationDelay = Math.random() * 0.25 + 's';
      layer.appendChild(piece);
      setTimeout(() => piece.remove(), 1700);
    }
  }

  // -------------------- AUTH UI --------------------
  function resetAuthSteps() {
    pendingPhone = '';
    document.getElementById('phone-check-form').classList.remove('hidden');
    document.getElementById('pin-login-form').classList.add('hidden');
    document.getElementById('register-form').classList.add('hidden');
    document.getElementById('input-login-pin').value = '';
    document.getElementById('input-reg-pin').value = '';
  }

  // -------------------- RENDERING --------------------
  function renderAll(animateNewStamps = false) {
    const authScreen = document.getElementById('auth-screen');
    const mainScreen = document.getElementById('main-screen');

    if (!currentMember) {
      authScreen.classList.remove('hidden');
      mainScreen.classList.add('hidden');
      return;
    }

    authScreen.classList.add('hidden');
    mainScreen.classList.remove('hidden');

    renderCard(currentMember, animateNewStamps);
    renderRewards(currentMember);
    renderHistory(currentMember);
    renderProfile(currentMember);
  }

  function renderCard(member, animateLast) {
    const firstName = member.name.trim().split(' ')[0];
    document.getElementById('header-greeting').textContent = `Halo, ${firstName}`;
    document.getElementById('card-member-name').textContent = member.name;
    document.getElementById('card-member-id').textContent = member.memberCode;

    const grid = document.getElementById('stamp-grid');
    grid.innerHTML = '';

    for (let i = 0; i < STAMPS_PER_CARD; i++) {
      const slotNum = i + 1;
      const isStamped = i < member.stamps;
      const milestone = MILESTONES.find((m) => m.at === slotNum);
      const slot = document.createElement('div');
      slot.className = 'stamp-slot';

      if (milestone) slot.classList.add('milestone-slot');
      if (isStamped) slot.classList.add('stamped');
      if (animateLast && isStamped && i === member.stamps - 1) slot.classList.add('stamp-pop');

      const isMilestone = Boolean(milestone);
      if (isStamped) {
        slot.innerHTML = isMilestone
          ? `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
               <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
             </svg>`
          : `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
               <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>
             </svg>`;
      } else {
        slot.innerHTML = isMilestone
          ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
               <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
             </svg>`
          : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
               <path d="M12 20.5l-1.3-1.18C5.6 14.7 2.5 11.9 2.5 8.5 2.5 5.7 4.7 3.5 7.5 3.5c1.6 0 3.1.75 4.5 2 1.4-1.25 2.9-2 4.5-2 2.8 0 5 2.2 5 5 0 3.4-3.1 6.2-8.2 10.82L12 20.5z"/>
             </svg>`;
      }

      if (milestone) {
        const tag = document.createElement('span');
        tag.className = 'slot-gift-tag';
        tag.textContent = milestone.shortTag;
        slot.appendChild(tag);
      }

      grid.appendChild(slot);
    }

    document.getElementById('stamp-count-label').innerHTML =
      `<strong>${member.stamps}</strong> / ${STAMPS_PER_CARD} Stamp`;
    document.getElementById('progress-fill').style.width =
      `${Math.min(100, (member.stamps / STAMPS_PER_CARD) * 100)}%`;

    const hintEl = document.getElementById('next-reward-hint');
    if (member.stamps < 5) {
      hintEl.textContent = `${5 - member.stamps} stamp lagi: Diskon Rp 10.000`;
    } else {
      hintEl.textContent = `${STAMPS_PER_CARD - member.stamps} stamp lagi: Gratis s.d Rp 30.000`;
    }

    const activeVouchers = member.vouchers.filter((v) => !v.used);
    const banner = document.getElementById('ready-voucher-banner');
    const navDot = document.getElementById('nav-reward-dot');

    if (activeVouchers.length > 0) {
      banner.classList.remove('hidden');
      navDot.classList.remove('hidden');
      document.getElementById('ready-voucher-title').textContent =
        `Kamu punya ${activeVouchers.length} Hadiah siap tukar!`;
    } else {
      banner.classList.add('hidden');
      navDot.classList.add('hidden');
    }
  }

  function renderRewards(member) {
    const activeVouchers = member.vouchers.filter((v) => !v.used);
    document.getElementById('voucher-count-pill').textContent = activeVouchers.length;

    const list = document.getElementById('active-vouchers-list');
    list.innerHTML = '';

    if (member.vouchers.length === 0) {
      list.innerHTML = `
        <div class="empty-state">
          Belum ada voucher aktif. Kumpulkan <strong>5 Stamp</strong> untuk membuka <strong>Diskon Rp 10.000</strong>!
        </div>
      `;
    } else {
      member.vouchers.forEach((v) => {
        const card = document.createElement('div');
        card.className = 'voucher-card' + (v.used ? ' used' : '');
        card.innerHTML = `
          <div class="voucher-info">
            <strong>${v.title}</strong>
            <p>${v.desc}</p>
            <span class="voucher-meta">${v.used ? 'Sudah ditukarkan' : 'Kode: ' + v.code}</span>
          </div>
          ${
            v.used
              ? '<span class="status-chip locked">Terpakai</span>'
              : `<button type="button" class="btn btn-primary btn-sm" data-show-voucher="${v.id}">Tunjukkan</button>`
          }
        `;
        list.appendChild(card);
      });
    }

    const mList = document.getElementById('milestone-list');
    mList.innerHTML = '';
    MILESTONES.forEach((m) => {
      const reached = member.stamps >= m.at;
      const remain = Math.max(0, m.at - member.stamps);
      const el = document.createElement('div');
      el.className = 'milestone-card';
      el.innerHTML = `
        <div class="milestone-badge">
          ${m.at}
          <span>Stamp</span>
        </div>
        <div class="milestone-body">
          <strong>${m.title}</strong>
          <p>${m.desc}</p>
        </div>
        <span class="status-chip ${reached ? 'unlocked' : 'locked'}">
          ${reached ? 'Tercapai' : `${remain} lagi`}
        </span>
      `;
      mList.appendChild(el);
    });
  }

  function renderHistory(member) {
    document.getElementById('stat-total-stamps').textContent = member.totalStamps;
    document.getElementById('stat-completed-cards').textContent = member.completedCards;
    document.getElementById('stat-total-spend').textContent = formatRupiah(member.totalSpend);

    const list = document.getElementById('history-list');
    list.innerHTML = '';

    if (member.history.length === 0) {
      list.innerHTML = `
        <div class="empty-state">
          Belum ada riwayat transaksi. Belanja minimal Rp 15.000 di Melophia untuk mendapatkan stamp pertama!
        </div>
      `;
      return;
    }

    member.history.forEach((item) => {
      const deltaLabel =
        item.type === 'stamp'
          ? `+${item.stampsDelta} Stamp`
          : item.type === 'reward'
            ? '🎁 Voucher'
            : 'Ditukar';

      const row = document.createElement('div');
      row.className = 'history-item';
      row.innerHTML = `
        <div class="history-left">
          <strong>${item.title}</strong>
          <span>${item.detail} • ${formatDate(item.date)}</span>
        </div>
        <span class="history-delta ${item.type === 'stamp' ? 'plus' : 'reward'}">${deltaLabel}</span>
      `;
      list.appendChild(row);
    });
  }

  function renderProfile(member) {
    document.getElementById('profile-name').textContent = member.name;
    document.getElementById('profile-phone').textContent = formatPhoneDisplay(member.phone);
    document.getElementById('profile-id').textContent = member.memberCode;
  }

  // -------------------- NAVIGATION & MODALS (iOS MOTION) --------------------
  function spawnDockEffects(btn, evt) {
    if (!btn) return;
    // Soft ripple inside dock button
    const rect = btn.getBoundingClientRect();
    const ripple = document.createElement('span');
    ripple.className = 'dock-ripple';
    ripple.style.left = evt && evt.clientX ? `${evt.clientX - rect.left}px` : '50%';
    ripple.style.top = evt && evt.clientY ? `${evt.clientY - rect.top}px` : '50%';
    btn.appendChild(ripple);
    setTimeout(() => ripple.remove(), 520);

    // Cute heart & sparkle burst particles (melophia.vercel.app style)
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const symbols = ['♥', '✦', '♥', '✧', '♥'];
    symbols.forEach((sym, idx) => {
      const p = document.createElement('span');
      p.className = 'burst-particle';
      p.textContent = sym;
      p.style.left = `${cx}px`;
      p.style.top = `${cy}px`;
      const angle = (-150 + idx * 30 + (Math.random() * 14 - 7)) * (Math.PI / 180);
      const dist = 28 + Math.random() * 18;
      p.style.setProperty('--bx', `${Math.cos(angle) * dist}px`);
      p.style.setProperty('--by', `${Math.sin(angle) * dist}px`);
      p.style.setProperty('--br', `${Math.round(Math.random() * 40 - 20)}deg`);
      document.body.appendChild(p);
      setTimeout(() => p.remove(), 750);
    });
  }

  function switchTab(tabId, evt = null) {
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === tabId);
    });

    let activeBtn = null;
    document.querySelectorAll('.nav-item').forEach((btn) => {
      const isMatch = btn.dataset.tab === tabId;
      btn.classList.toggle('active', isMatch);
      if (isMatch) activeBtn = btn;
    });

    const pill = document.getElementById('dock-pill');
    if (pill && activeBtn) {
      const idx = Number(activeBtn.dataset.index || 0);
      pill.style.transform = `translateX(${idx * 100}%)`;
    }

    if (evt && activeBtn) {
      spawnDockEffects(activeBtn, evt);
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openModal(modalId) {
    document.getElementById(modalId).classList.remove('hidden');
  }

  function closeAllModals() {
    document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
  }

  async function refreshSession(silent = false) {
    try {
      const prevStamps = currentMember ? currentMember.totalStamps : null;
      const data = await api('/api/member/me');
      currentMember = data.member;
      const gotNew = prevStamps !== null && currentMember.totalStamps > prevStamps;
      renderAll(gotNew);
      if (gotNew) {
        showToast('Stamp baru masuk ke kartu kamu!');
      } else if (!silent) {
        showToast('Data kartu sudah terbaru.');
      }
    } catch {
      currentMember = null;
      renderAll();
    }
  }

  // -------------------- EVENT LISTENERS --------------------
  function bindEvents() {
    // Step 1: Check Phone
    document.getElementById('phone-check-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const rawPhone = document.getElementById('input-phone').value.trim();
      try {
        const res = await api('/api/auth/check-phone', {
          method: 'POST',
          body: JSON.stringify({ phone: rawPhone })
        });
        pendingPhone = rawPhone;
        document.getElementById('phone-check-form').classList.add('hidden');

        if (res.exists) {
          document.getElementById('returning-greeting').textContent = `Halo lagi, ${res.name}!`;
          document.getElementById('returning-phone-label').textContent = formatPhoneDisplay(rawPhone);
          document.getElementById('pin-login-form').classList.remove('hidden');
          document.getElementById('input-login-pin').focus();
        } else {
          document.getElementById('register-phone-label').textContent = formatPhoneDisplay(rawPhone);
          document.getElementById('register-form').classList.remove('hidden');
          document.getElementById('input-reg-name').focus();
        }
      } catch (err) {
        showToast(err.message);
      }
    });

    // Reset auth step
    document.querySelectorAll('[data-reset-auth]').forEach((btn) => {
      btn.addEventListener('click', resetAuthSteps);
    });

    // Step 2A: Login with PIN
    document.getElementById('pin-login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const pin = document.getElementById('input-login-pin').value.trim();
      try {
        const res = await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ phone: pendingPhone, pin })
        });
        currentMember = res.member;
        resetAuthSteps();
        renderAll();
        window.scrollTo(0, 0);
        showToast(`Selamat datang kembali, ${currentMember.name}!`);
      } catch (err) {
        showToast(err.message);
      }
    });

    // Step 2B: Register new member
    document.getElementById('register-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('input-reg-name').value.trim();
      const pin = document.getElementById('input-reg-pin').value.trim();
      try {
        const res = await api('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ phone: pendingPhone, name, pin })
        });
        currentMember = res.member;
        resetAuthSteps();
        renderAll();
        window.scrollTo(0, 0);
        showToast(`Kartu Member Melophia berhasil dibuat!`);
      } catch (err) {
        showToast(err.message);
      }
    });

    // Refresh button
    document.getElementById('btn-refresh').addEventListener('click', () => refreshSession(false));
    window.addEventListener('focus', () => {
      if (currentMember) refreshSession(true);
    });

    // Bottom nav & jump tabs
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', (e) => switchTab(btn.dataset.tab, e));
    });
    document.querySelectorAll('[data-jump-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.jumpTab));
    });

    // Modals close
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', closeAllModals);
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeAllModals();
      });
    });

    // Open Claim Code
    document.getElementById('btn-claim-code').addEventListener('click', () => {
      document.getElementById('input-claim-code').value = '';
      openModal('modal-claim');
    });

    // Submit Claim Code
    document.getElementById('claim-code-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = document.getElementById('input-claim-code').value.trim().toUpperCase();
      try {
        const res = await api('/api/member/claim-code', {
          method: 'POST',
          body: JSON.stringify({ code })
        });
        currentMember = res.member;
        closeAllModals();
        renderAll(true);
        if (res.unlockedRewards && res.unlockedRewards.length > 0) {
          launchConfetti();
          showToast(`Selamat! Hadiah terbuka: ${res.unlockedRewards[res.unlockedRewards.length - 1].title}`);
        } else {
          showToast('Stamp berhasil diklaim!');
        }
      } catch (err) {
        showToast(err.message);
      }
    });

    // Show Voucher Modal
    document.getElementById('active-vouchers-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-show-voucher]');
      if (!btn || !currentMember) return;
      const voucher = currentMember.vouchers.find((v) => String(v.id) === btn.dataset.showVoucher);
      if (!voucher) return;
      document.getElementById('ticket-title').textContent = voucher.title;
      document.getElementById('ticket-desc').textContent = voucher.desc;
      document.getElementById('ticket-code').textContent = voucher.code;
      openModal('modal-voucher');
    });

    // Logout
    document.getElementById('btn-logout').addEventListener('click', async () => {
      try {
        await api('/api/auth/logout', { method: 'POST' });
      } finally {
        currentMember = null;
        resetAuthSteps();
        renderAll();
        window.scrollTo(0, 0);
        showToast('Kamu sudah keluar dari akun.');
      }
    });
  }

  // -------------------- INIT --------------------
  bindEvents();
  refreshSession(true);
})();
