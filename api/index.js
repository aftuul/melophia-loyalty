import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const MIN_PURCHASE = 15000;
const STAMPS_PER_CARD = 10;
const SESSION_DAYS = 30;

const ADMIN_DEFAULT_USER = (process.env.ADMIN_USER || 'admin').trim().toLowerCase();
const ADMIN_DEFAULT_PASS = process.env.ADMIN_PASS || 'melophia15k';

const MILESTONES = [
  {
    at: 5,
    codePrefix: 'V10K-',
    title: 'Voucher Diskon Rp 10.000',
    desc: 'Potongan langsung Rp 10.000 untuk transaksi berikutnya di Melophia.'
  },
  {
    at: 10,
    codePrefix: 'FREE-',
    title: 'Gratis 1 Produk Pilihan (Maks. Rp 30.000)',
    desc: 'Tukar dengan 1 produk pilihan favoritmu senilai maksimal Rp 30.000.'
  }
];

let supabaseClient = null;
function getSupabase() {
  if (supabaseClient) return supabaseClient;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      'Konfigurasi Supabase belum diisi. Set SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY di Environment Variables.'
    );
  }
  supabaseClient = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  return supabaseClient;
}

// ==================== SECURITY HELPERS ====================
function hashSecret(secret) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(secret), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifySecret(secret, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  const derived = crypto.scryptSync(String(secret), salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function sanitizePhone(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('62')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

function generateRandomCode(prefix, length) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  const bytes = crypto.randomBytes(length);
  for (let i = 0; i < length; i++) {
    result += chars[bytes[i] % chars.length];
  }
  return prefix + result;
}

async function generateUniqueMemberCode(sb) {
  for (let i = 0; i < 15; i++) {
    const code = 'MLP-' + Math.floor(1000 + Math.random() * 9000);
    const { data } = await sb.from('members').select('id').eq('member_code', code).maybeSingle();
    if (!data) return code;
  }
  return 'MLP-' + Date.now().toString().slice(-5);
}

async function ensureDefaultAdmin(sb) {
  const { data: existing } = await sb
    .from('admins')
    .select('id')
    .eq('username', ADMIN_DEFAULT_USER)
    .maybeSingle();

  if (!existing) {
    await sb.from('admins').insert({
      username: ADMIN_DEFAULT_USER,
      password_hash: hashSecret(ADMIN_DEFAULT_PASS),
      display_name: 'Kasir Melophia',
      created_at: Date.now()
    });
  }
}

// ==================== SESSION & COOKIE HELPERS ====================
function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > -1) {
      const k = part.slice(0, idx).trim();
      const v = decodeURIComponent(part.slice(idx + 1).trim());
      cookies[k] = v;
    }
  });
  return cookies;
}

function makeCookieHeader(name, value, maxAgeSeconds) {
  const isProd = Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production');
  const secureFlag = isProd ? '; Secure' : '';
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secureFlag}`;
}

async function createSession(sb, role, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const expiresAt = now + SESSION_DAYS * 24 * 60 * 60 * 1000;
  const { error } = await sb.from('sessions').insert({
    token,
    role,
    user_id: userId,
    expires_at: expiresAt,
    created_at: now
  });
  if (error) throw new Error(error.message);
  return { token, expiresAt };
}

async function getSession(sb, req, cookieName, expectedRole) {
  const cookies = parseCookies(req);
  const token = cookies[cookieName];
  if (!token) return null;

  const { data: row } = await sb
    .from('sessions')
    .select('token, role, user_id, expires_at')
    .eq('token', token)
    .eq('role', expectedRole)
    .maybeSingle();

  if (!row) return null;
  if (Number(row.expires_at) < Date.now()) {
    await sb.from('sessions').delete().eq('token', token);
    return null;
  }
  return row;
}

// ==================== DOMAIN LOGIC ====================
async function getMemberPayload(sb, memberId) {
  const { data: m, error: mErr } = await sb
    .from('members')
    .select('*')
    .eq('id', memberId)
    .maybeSingle();

  if (mErr || !m) return null;

  const [{ data: vouchers }, { data: history }] = await Promise.all([
    sb
      .from('vouchers')
      .select('id, code, title, description, milestone_at, used, issued_at, used_at')
      .eq('member_id', memberId)
      .order('used', { ascending: true })
      .order('issued_at', { ascending: false }),
    sb
      .from('transactions')
      .select('id, type, title, detail, amount, stamps_delta, created_at')
      .eq('member_id', memberId)
      .order('created_at', { ascending: false })
      .limit(50)
  ]);

  return {
    id: Number(m.id),
    memberCode: m.member_code,
    phone: m.phone,
    name: m.name,
    stamps: Number(m.stamps),
    milestone5Awarded: Boolean(m.milestone5_awarded),
    totalStamps: Number(m.total_stamps),
    completedCards: Number(m.completed_cards),
    totalSpend: Number(m.total_spend),
    createdAt: Number(m.created_at),
    vouchers: (vouchers || []).map((v) => ({
      id: Number(v.id),
      code: v.code,
      title: v.title,
      desc: v.description,
      milestoneAt: Number(v.milestone_at),
      used: Boolean(v.used),
      issuedAt: Number(v.issued_at),
      usedAt: v.used_at ? Number(v.used_at) : null
    })),
    history: (history || []).map((h) => ({
      id: Number(h.id),
      type: h.type,
      title: h.title,
      detail: h.detail,
      amount: Number(h.amount),
      stampsDelta: Number(h.stamps_delta),
      date: Number(h.created_at)
    }))
  };
}

async function awardStampsToMember(sb, memberId, count, amount, sourceLabel) {
  const { data: member, error: mErr } = await sb
    .from('members')
    .select('*')
    .eq('id', memberId)
    .maybeSingle();

  if (mErr || !member) throw new Error('Member tidak ditemukan.');

  let currentStamps = Number(member.stamps);
  let milestone5Awarded = Boolean(member.milestone5_awarded);
  const totalStamps = Number(member.total_stamps) + count;
  let completedCards = Number(member.completed_cards);
  const totalSpend = Number(member.total_spend) + amount;
  const now = Date.now();

  const unlockedRewards = [];
  const newVouchers = [];
  const newTx = [
    {
      member_id: memberId,
      type: 'stamp',
      title: 'Belanja di Melophia',
      detail: `Transaksi Rp ${Number(amount).toLocaleString('id-ID')} (${sourceLabel})`,
      amount,
      stamps_delta: count,
      created_at: now
    }
  ];

  for (let i = 0; i < count; i++) {
    currentStamps += 1;

    if (currentStamps === 5 && !milestone5Awarded) {
      milestone5Awarded = true;
      const m5 = MILESTONES[0];
      const vCode = generateRandomCode(m5.codePrefix, 5);
      newVouchers.push({
        member_id: memberId,
        code: vCode,
        title: m5.title,
        description: m5.desc,
        milestone_at: 5,
        used: false,
        issued_at: now + 1 + i
      });
      newTx.push({
        member_id: memberId,
        type: 'reward',
        title: 'Hadiah 5 Stamp Terbuka!',
        detail: `${m5.title} (${vCode})`,
        amount: 0,
        stamps_delta: 0,
        created_at: now + 1 + i
      });
      unlockedRewards.push({ title: m5.title, code: vCode });
    }

    if (currentStamps >= STAMPS_PER_CARD) {
      const m10 = MILESTONES[1];
      const vCode = generateRandomCode(m10.codePrefix, 5);
      newVouchers.push({
        member_id: memberId,
        code: vCode,
        title: m10.title,
        description: m10.desc,
        milestone_at: 10,
        used: false,
        issued_at: now + 2 + i
      });
      newTx.push({
        member_id: memberId,
        type: 'reward',
        title: 'Kartu Penuh! Hadiah 10 Stamp',
        detail: `${m10.title} (${vCode})`,
        amount: 0,
        stamps_delta: 0,
        created_at: now + 2 + i
      });
      unlockedRewards.push({ title: m10.title, code: vCode });
      completedCards += 1;
      currentStamps = 0;
      milestone5Awarded = false;
    }
  }

  const { error: updErr } = await sb
    .from('members')
    .update({
      stamps: currentStamps,
      milestone5_awarded: milestone5Awarded,
      total_stamps: totalStamps,
      completed_cards: completedCards,
      total_spend: totalSpend
    })
    .eq('id', memberId);

  if (updErr) throw new Error(updErr.message);

  if (newVouchers.length > 0) {
    const { error: vErr } = await sb.from('vouchers').insert(newVouchers);
    if (vErr) throw new Error(vErr.message);
  }

  const { error: txErr } = await sb.from('transactions').insert(newTx);
  if (txErr) throw new Error(txErr.message);

  return {
    member: await getMemberPayload(sb, memberId),
    unlockedRewards
  };
}

// ==================== HTTP UTILITIES ====================
function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function readJsonBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      return Promise.resolve(req.body ? JSON.parse(req.body) : {});
    }
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 100_000) {
        reject(new Error('Payload terlalu besar'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Format JSON tidak valid'));
      }
    });
    req.on('error', reject);
  });
}

// ==================== MAIN API HANDLER (Vercel + Local) ====================
export default async function handler(req, res) {
  try {
    const sb = getSupabase();
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = req.method;

    // ---------- CUSTOMER AUTH ----------
    if (pathname === '/api/auth/check-phone' && method === 'POST') {
      const body = await readJsonBody(req);
      const phone = sanitizePhone(body.phone);
      if (phone.length < 9) {
        return sendJson(res, 400, { error: 'Masukkan nomor WhatsApp/HP yang valid (min. 9 digit).' });
      }
      const { data: existing } = await sb
        .from('members')
        .select('name')
        .eq('phone', phone)
        .maybeSingle();

      return sendJson(res, 200, {
        exists: Boolean(existing),
        name: existing ? existing.name : null
      });
    }

    if (pathname === '/api/auth/register' && method === 'POST') {
      const body = await readJsonBody(req);
      const phone = sanitizePhone(body.phone);
      const name = String(body.name || '').trim();
      const pin = String(body.pin || '').trim();

      if (phone.length < 9) return sendJson(res, 400, { error: 'Nomor HP minimal 9 digit.' });
      if (name.length < 2) return sendJson(res, 400, { error: 'Nama panggilan minimal 2 huruf.' });
      if (!/^\d{4}$/.test(pin)) return sendJson(res, 400, { error: 'PIN harus berupa 4 angka.' });

      const { data: exists } = await sb.from('members').select('id').eq('phone', phone).maybeSingle();
      if (exists) {
        return sendJson(res, 409, { error: 'Nomor HP sudah terdaftar. Silakan langsung Masuk dengan PIN kamu.' });
      }

      const memberCode = await generateUniqueMemberCode(sb);
      const { data: inserted, error: insErr } = await sb
        .from('members')
        .insert({
          member_code: memberCode,
          phone,
          name,
          pin_hash: hashSecret(pin),
          created_at: Date.now()
        })
        .select('id')
        .single();

      if (insErr) throw new Error(insErr.message);

      const memberId = Number(inserted.id);
      const session = await createSession(sb, 'member', memberId);
      const cookie = makeCookieHeader('melophia_member', session.token, SESSION_DAYS * 86400);

      return sendJson(res, 201, { member: await getMemberPayload(sb, memberId) }, { 'Set-Cookie': cookie });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const phone = sanitizePhone(body.phone);
      const pin = String(body.pin || '').trim();

      if (phone.length < 9 || !/^\d{4}$/.test(pin)) {
        return sendJson(res, 400, { error: 'Masukkan nomor HP dan PIN 4 digit dengan benar.' });
      }

      const { data: member } = await sb
        .from('members')
        .select('id, pin_hash')
        .eq('phone', phone)
        .maybeSingle();

      if (!member || !verifySecret(pin, member.pin_hash)) {
        return sendJson(res, 401, { error: 'Nomor HP atau PIN salah.' });
      }

      const session = await createSession(sb, 'member', Number(member.id));
      const cookie = makeCookieHeader('melophia_member', session.token, SESSION_DAYS * 86400);

      return sendJson(
        res,
        200,
        { member: await getMemberPayload(sb, Number(member.id)) },
        { 'Set-Cookie': cookie }
      );
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const sess = await getSession(sb, req, 'melophia_member', 'member');
      if (sess) await sb.from('sessions').delete().eq('token', sess.token);
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': makeCookieHeader('melophia_member', '', 0) });
    }

    if (pathname === '/api/member/me' && method === 'GET') {
      const sess = await getSession(sb, req, 'melophia_member', 'member');
      if (!sess) return sendJson(res, 401, { error: 'Belum masuk' });
      const member = await getMemberPayload(sb, Number(sess.user_id));
      if (!member) return sendJson(res, 401, { error: 'Akun tidak ditemukan' });
      return sendJson(res, 200, { member });
    }

    if (pathname === '/api/member/claim-code' && method === 'POST') {
      const sess = await getSession(sb, req, 'melophia_member', 'member');
      if (!sess) return sendJson(res, 401, { error: 'Silakan masuk terlebih dahulu.' });

      const body = await readJsonBody(req);
      const code = String(body.code || '').trim().toUpperCase();
      if (!code) return sendJson(res, 400, { error: 'Masukkan kode klaim dari kasir.' });

      const { data: claim } = await sb.from('claim_codes').select('*').eq('code', code).maybeSingle();
      if (!claim) {
        return sendJson(res, 404, { error: 'Kode klaim tidak ditemukan. Cek kembali kode dari kasir.' });
      }
      if (claim.used) {
        return sendJson(res, 400, { error: 'Kode klaim ini sudah pernah digunakan.' });
      }

      await sb
        .from('claim_codes')
        .update({ used: true, used_by_member_id: Number(sess.user_id), used_at: Date.now() })
        .eq('code', code);

      const result = await awardStampsToMember(
        sb,
        Number(sess.user_id),
        Number(claim.stamps),
        Number(claim.amount),
        `Kode ${code}`
      );
      return sendJson(res, 200, result);
    }

    // ---------- ADMIN / KASIR ----------
    if (pathname === '/api/admin/login' && method === 'POST') {
      await ensureDefaultAdmin(sb);
      const body = await readJsonBody(req);
      const username = String(body.username || '').trim().toLowerCase();
      const password = String(body.password || '');

      const { data: admin } = await sb
        .from('admins')
        .select('*')
        .eq('username', username)
        .maybeSingle();

      if (!admin || !verifySecret(password, admin.password_hash)) {
        return sendJson(res, 401, { error: 'Username atau password kasir salah.' });
      }

      const session = await createSession(sb, 'admin', Number(admin.id));
      const cookie = makeCookieHeader('melophia_admin', session.token, 7 * 86400);

      return sendJson(
        res,
        200,
        { admin: { id: Number(admin.id), username: admin.username, displayName: admin.display_name } },
        { 'Set-Cookie': cookie }
      );
    }

    if (pathname === '/api/admin/logout' && method === 'POST') {
      const sess = await getSession(sb, req, 'melophia_admin', 'admin');
      if (sess) await sb.from('sessions').delete().eq('token', sess.token);
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': makeCookieHeader('melophia_admin', '', 0) });
    }

    if (pathname === '/api/admin/me' && method === 'GET') {
      const sess = await getSession(sb, req, 'melophia_admin', 'admin');
      if (!sess) return sendJson(res, 401, { error: 'Belum login kasir' });
      const { data: admin } = await sb
        .from('admins')
        .select('id, username, display_name')
        .eq('id', Number(sess.user_id))
        .maybeSingle();

      if (!admin) return sendJson(res, 401, { error: 'Admin tidak ditemukan' });
      return sendJson(res, 200, {
        admin: { id: Number(admin.id), username: admin.username, displayName: admin.display_name }
      });
    }

    if (pathname === '/api/admin/overview' && method === 'GET') {
      const sess = await getSession(sb, req, 'melophia_admin', 'admin');
      if (!sess) return sendJson(res, 401, { error: 'Akses khusus kasir/admin.' });

      const q = (url.searchParams.get('q') || '').trim();
      let memberQuery = sb
        .from('members')
        .select('id, member_code, phone, name, stamps, total_stamps, completed_cards, total_spend, created_at')
        .order('created_at', { ascending: false })
        .limit(50);

      if (q) {
        const cleanQ = q.replace(/[,%()]/g, '');
        memberQuery = memberQuery.or(
          `name.ilike.%${cleanQ}%,phone.ilike.%${cleanQ}%,member_code.ilike.%${cleanQ}%`
        );
      }

      const [
        { data: members },
        { data: allMembersForStats },
        { data: activeVouchers },
        { count: redeemedCount },
        { data: recentTxRaw },
        { data: recentCodes }
      ] = await Promise.all([
        memberQuery,
        sb.from('members').select('total_stamps'),
        sb
          .from('vouchers')
          .select('id, member_id, code, title, description, issued_at')
          .eq('used', false)
          .order('issued_at', { ascending: false }),
        sb.from('vouchers').select('*', { count: 'exact', head: true }).eq('used', true),
        sb
          .from('transactions')
          .select('id, type, title, detail, amount, stamps_delta, created_at, members(name, member_code)')
          .order('created_at', { ascending: false })
          .limit(20),
        sb
          .from('claim_codes')
          .select('code, amount, stamps, used, created_at')
          .order('created_at', { ascending: false })
          .limit(8)
      ]);

      const voucherMap = {};
      for (const v of activeVouchers || []) {
        const mid = Number(v.member_id);
        if (!voucherMap[mid]) voucherMap[mid] = [];
        voucherMap[mid].push(v);
      }

      const totalStampsSum = (allMembersForStats || []).reduce(
        (acc, row) => acc + Number(row.total_stamps || 0),
        0
      );

      return sendJson(res, 200, {
        stats: {
          totalMembers: (allMembersForStats || []).length,
          totalStamps: totalStampsSum,
          activeVouchers: (activeVouchers || []).length,
          redeemedVouchers: redeemedCount || 0
        },
        members: (members || []).map((m) => ({
          id: Number(m.id),
          memberCode: m.member_code,
          phone: m.phone,
          name: m.name,
          stamps: Number(m.stamps),
          totalStamps: Number(m.total_stamps),
          completedCards: Number(m.completed_cards),
          totalSpend: Number(m.total_spend),
          activeVouchers: voucherMap[Number(m.id)] || []
        })),
        recentTx: (recentTxRaw || []).map((tx) => ({
          id: Number(tx.id),
          type: tx.type,
          title: tx.title,
          detail: tx.detail,
          amount: Number(tx.amount),
          stamps_delta: Number(tx.stamps_delta),
          created_at: Number(tx.created_at),
          member_name: tx.members?.name || '-',
          member_code: tx.members?.member_code || '-'
        })),
        recentCodes: recentCodes || []
      });
    }

    if (pathname === '/api/admin/create-member' && method === 'POST') {
      const sess = await getSession(sb, req, 'melophia_admin', 'admin');
      if (!sess) return sendJson(res, 401, { error: 'Akses khusus kasir/admin.' });

      const body = await readJsonBody(req);
      const phone = sanitizePhone(body.phone);
      const name = String(body.name || '').trim();
      let pin = String(body.pin || '').trim();
      const initialStamps = Math.max(0, Math.min(50, Math.floor(Number(body.initialStamps || 0))));
      const note = String(body.note || '').trim();

      if (phone.length < 9) return sendJson(res, 400, { error: 'Nomor HP minimal 9 digit.' });
      if (name.length < 2) return sendJson(res, 400, { error: 'Nama pelanggan minimal 2 huruf.' });

      if (!pin) {
        pin = phone.slice(-4).padStart(4, '0');
      }
      if (!/^\d{4}$/.test(pin)) {
        return sendJson(res, 400, { error: 'PIN harus berupa 4 angka (atau kosongkan untuk otomatis 4 digit terakhir No. HP).' });
      }

      const { data: exists } = await sb.from('members').select('id').eq('phone', phone).maybeSingle();
      if (exists) {
        return sendJson(res, 409, { error: 'Nomor HP ini sudah terdaftar sebagai member.' });
      }

      const memberCode = await generateUniqueMemberCode(sb);
      const { data: inserted, error: insErr } = await sb
        .from('members')
        .insert({
          member_code: memberCode,
          phone,
          name,
          pin_hash: hashSecret(pin),
          created_at: Date.now()
        })
        .select('id')
        .single();

      if (insErr) throw new Error(insErr.message);

      const memberId = Number(inserted.id);
      let unlockedRewards = [];
      let memberPayload;

      if (initialStamps > 0) {
        const estimatedAmount = initialStamps * MIN_PURCHASE;
        const sourceLabel = note ? `Riwayat sebelumnya: ${note}` : 'Riwayat pembelian sebelumnya (Admin)';
        const awarded = await awardStampsToMember(sb, memberId, initialStamps, estimatedAmount, sourceLabel);
        memberPayload = awarded.member;
        unlockedRewards = awarded.unlockedRewards;
      } else {
        memberPayload = await getMemberPayload(sb, memberId);
      }

      return sendJson(res, 201, {
        member: memberPayload,
        pinUsed: pin,
        unlockedRewards
      });
    }

    if (pathname === '/api/admin/give-stamp' && method === 'POST') {
      const sess = await getSession(sb, req, 'melophia_admin', 'admin');
      if (!sess) return sendJson(res, 401, { error: 'Akses khusus kasir/admin.' });

      const body = await readJsonBody(req);
      const memberId = Number(body.memberId);
      const amount = Number(body.amount || 0);
      const allowMultiple = Boolean(body.allowMultiple);

      if (!memberId) return sendJson(res, 400, { error: 'Pilih member terlebih dahulu.' });
      if (amount < MIN_PURCHASE) {
        return sendJson(res, 400, {
          error: `Minimal pembelian Rp ${MIN_PURCHASE.toLocaleString('id-ID')} untuk mendapatkan stamp.`
        });
      }

      const stamps = allowMultiple ? Math.floor(amount / MIN_PURCHASE) : 1;
      const result = await awardStampsToMember(sb, memberId, stamps, amount, 'Kasir Melophia');
      return sendJson(res, 200, { ...result, stampsAdded: stamps });
    }

    if (pathname === '/api/admin/generate-code' && method === 'POST') {
      const sess = await getSession(sb, req, 'melophia_admin', 'admin');
      if (!sess) return sendJson(res, 401, { error: 'Akses khusus kasir/admin.' });

      const body = await readJsonBody(req);
      const amount = Number(body.amount || MIN_PURCHASE);
      const allowMultiple = Boolean(body.allowMultiple);

      if (amount < MIN_PURCHASE) {
        return sendJson(res, 400, {
          error: `Minimal pembelian Rp ${MIN_PURCHASE.toLocaleString('id-ID')} untuk membuat kode klaim.`
        });
      }

      const stamps = allowMultiple ? Math.floor(amount / MIN_PURCHASE) : 1;
      const code = generateRandomCode('ML', 4);

      const { error: insErr } = await sb.from('claim_codes').insert({
        code,
        amount,
        stamps,
        used: false,
        created_at: Date.now()
      });
      if (insErr) throw new Error(insErr.message);

      return sendJson(res, 201, { code, amount, stamps });
    }

    if (pathname === '/api/admin/redeem-voucher' && method === 'POST') {
      const sess = await getSession(sb, req, 'melophia_admin', 'admin');
      if (!sess) return sendJson(res, 401, { error: 'Akses khusus kasir/admin.' });

      const body = await readJsonBody(req);
      const code = String(body.code || '').trim().toUpperCase();
      if (!code) return sendJson(res, 400, { error: 'Masukkan kode voucher.' });

      const { data: voucher } = await sb
        .from('vouchers')
        .select('*, members(name, member_code)')
        .eq('code', code)
        .maybeSingle();

      if (!voucher) return sendJson(res, 404, { error: 'Kode voucher tidak ditemukan.' });
      if (voucher.used) return sendJson(res, 400, { error: 'Voucher ini sudah pernah ditukarkan.' });

      const now = Date.now();
      await sb.from('vouchers').update({ used: true, used_at: now }).eq('id', voucher.id);
      await sb.from('transactions').insert({
        member_id: voucher.member_id,
        type: 'redeem',
        title: 'Penukaran Voucher',
        detail: `${voucher.title} (${voucher.code})`,
        amount: 0,
        stamps_delta: 0,
        created_at: now
      });

      return sendJson(res, 200, {
        voucher: {
          code: voucher.code,
          title: voucher.title,
          memberName: voucher.members?.name || '-',
          memberCode: voucher.members?.member_code || '-'
        }
      });
    }

    return sendJson(res, 404, { error: 'Endpoint API tidak ditemukan.' });
  } catch (err) {
    console.error('[API Error]', err);
    return sendJson(res, 500, { error: err.message || 'Terjadi kesalahan server.' });
  }
}
