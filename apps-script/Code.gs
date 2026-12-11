/**
 * UPA KONTRAKTOR — Google Apps Script Backend (Code.gs)
 * ---------------------------------------------------------------------------
 * Database utama : Google Spreadsheet "UPA co DATABASE" (12 sheet)
 *   Proyek, Users, Pekerja, Jurnal, Absensi, Operasional, Transaksi,
 *   Hutang, Foto, Inventaris, RAB, Config
 * Penyimpanan file: Google Drive (foto lapangan per proyek)
 *
 * Dua jalur akses, satu dispatcher (handle_):
 *   1. google.script.run.apiCall(req)  -> saat index.html dibuka dari URL Apps Script
 *   2. HTTP POST ke URL Web App         -> saat dibuka dari GitHub Pages / Android / iOS
 *
 * LANGKAH PERTAMA: jalankan fungsi setupDatabase() sekali dari editor Apps Script.
 * Password awal akun DIREKTUR & ADMIN akan muncul di Execution log.
 * ---------------------------------------------------------------------------
 */

const CONFIG = {
  SPREADSHEET_ID: '1MMfMx5ww1Q4lJBx88eG810t4fPeOj_I_3Db31iFapqA',
  DRIVE_FOLDER_ID: '1KfiaVCEZy93TEjwVTEFzrsCmef8NuvHs',
  PHOTO_SUBFOLDER: 'Foto Lapangan',
  TOKEN_TTL_HOURS: 24 * 14,      // sesi login berlaku 14 hari
  LOGIN_MAX_FAIL: 5,             // salah password 5x -> dikunci sementara
  LOGIN_LOCK_SECONDS: 600,
  SHARE_PHOTOS_BY_LINK: true     // foto bisa tampil di aplikasi (siapa pun yang punya link bisa melihat)
};

const SCHEMA = {
  Proyek:      ['ID_Proyek', 'Nama_Proyek', 'Lokasi', 'Tanggal_Mulai', 'Folder_ID', 'Dibuat', 'Diubah'],
  Users:       ['ID_User', 'Username', 'Password', 'Nama_Lengkap', 'Role', 'ID_Proyek', 'Lokasi_Tugas', 'Diubah'],
  Pekerja:     ['ID_Pekerja', 'ID_Proyek', 'Nama_Pekerja', 'Kategori', 'Upah_Harian', 'Tarif_Lembur'],
  Jurnal:      ['ID_Jurnal', 'ID_Proyek', 'Tanggal', 'No_Laporan', 'Pengawas', 'Cuaca_Pagi', 'Cuaca_Siang', 'Cuaca_Sore', 'Uraian_Pekerjaan', 'Material_Masuk'],
  Absensi:     ['ID_Absensi', 'ID_Proyek', 'Tanggal', 'Nama_Pekerja', 'Kategori', 'Upah_Harian', 'Tarif_Lembur', 'Hadir', 'Jam_Lembur', 'Biaya_Lembur', 'Pinjaman_Rabu', 'Total_Upah'],
  Operasional: ['ID_OP', 'ID_Proyek', 'Tanggal', 'Jenis', 'Sumber', 'Qty', 'Harga_Satuan', 'Nominal', 'Keterangan'],
  Transaksi:   ['ID_Transaksi', 'ID_Proyek', 'Tanggal', 'Kategori', 'Uraian', 'Jumlah'],
  Hutang:      ['ID_Hutang', 'ID_Proyek', 'Tanggal', 'Nama_Pekerja', 'Jenis', 'Nominal', 'Keterangan'],
  Foto:        ['ID_Foto', 'ID_Proyek', 'Tanggal', 'Caption', 'File_ID', 'Url'],
  Inventaris:  ['ID_Inventaris', 'ID_Proyek', 'Jenis', 'Kode', 'Nama_Barang', 'Merk', 'Total', 'Baik', 'Rusak', 'Satuan', 'Keterangan'],
  RAB:         ['ID_Proyek', 'No', 'Uraian', 'Volume', 'Satuan', 'Harga_Satuan', 'Jumlah'],
  Config:      ['Key', 'Value']
};

// Kolom yang dipaksa format teks agar Sheets tidak mengubahnya jadi tanggal/angka
const TEXT_COLUMNS = ['ID_Proyek', 'ID_User', 'ID_Pekerja', 'ID_Jurnal', 'ID_Absensi', 'ID_OP', 'ID_Transaksi',
  'ID_Hutang', 'ID_Foto', 'ID_Inventaris', 'File_ID', 'Folder_ID', 'Username', 'Password', 'Tanggal',
  'Tanggal_Mulai', 'No_Laporan', 'Kode', 'No', 'Key', 'Value', 'Material_Masuk'];

// Kolom yang disimpan sebagai JSON
const JSON_COLUMNS = ['Material_Masuk'];

const MGMT_ROLES = ['DIREKTUR', 'ADMIN'];

// ===========================================================================
// 1. ENTRY POINTS
// ===========================================================================
function doGet(e) {
  if (e && e.parameter && e.parameter.ping) {
    return jsonOut_({ ok: true, data: { app: 'UPA KONTRAKTOR', time: new Date().toISOString() } });
  }
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('UPA KONTRAKTOR — Daily Inspector Recap')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return jsonOut_({ ok: false, code: 'BAD_REQUEST', error: 'Format permintaan tidak valid.' });
  }
  return jsonOut_(handle_(req));
}

/** Dipanggil dari index.html via google.script.run saat dibuka dari URL Apps Script. */
function apiCall(req) {
  return handle_(req || {});
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ===========================================================================
// 2. DISPATCHER + OTORISASI
// ===========================================================================
const ACTIONS = {
  checkAppKey:              { auth: false, fn: () => ({ success: true, app: 'UPA KONTRAKTOR' }) },
  loginUser:                { auth: false, fn: loginUser_ },
  getActivationInfo:        { auth: true,  mgmt: true, fn: getActivationInfo_ },
  rotateAppKey:             { auth: true,  mgmt: true, write: true, fn: rotateAppKey_ },
  getSession:               { auth: true,  fn: (s) => ({ user: publicUser_(s.user, false) }) },
  getMasterBootstrap:       { auth: true,  fn: getMasterBootstrap_ },
  getProjectBundle:         { auth: true,  fn: getProjectBundle_ },
  upsertProject:            { auth: true,  mgmt: true, write: true, fn: upsertProject_ },
  deleteProjectById:        { auth: true,  mgmt: true, write: true, fn: deleteProjectById_ },
  upsertSupervisorUser:     { auth: true,  mgmt: true, write: true, fn: upsertSupervisorUser_ },
  deleteSupervisorUser:     { auth: true,  mgmt: true, write: true, fn: deleteSupervisorUser_ },
  updateUserPassword:       { auth: true,  write: true, fn: updateUserPassword_ },
  upsertWorker:             { auth: true,  write: true, fn: upsertWorker_ },
  deleteWorker:             { auth: true,  write: true, fn: deleteWorker_ },
  saveDailyReportBundle:    { auth: true,  write: true, fn: saveDailyReportBundle_ },
  deleteDailyReportByDate:  { auth: true,  write: true, fn: deleteDailyReportByDate_ },
  addManualOp:              { auth: true,  write: true, fn: (s, item) => addProjectRow_(s, 'Operasional', item) },
  deleteOpEntry:            { auth: true,  write: true, fn: (s, id) => deleteProjectRowById_(s, 'Operasional', 'ID_OP', id) },
  addDebtEntry:             { auth: true,  write: true, fn: (s, item) => addProjectRow_(s, 'Hutang', item) },
  deleteDebtEntry:          { auth: true,  write: true, fn: (s, id) => deleteProjectRowById_(s, 'Hutang', 'ID_Hutang', id) },
  addProjectTransaction:    { auth: true,  write: true, fn: (s, item) => addProjectRow_(s, 'Transaksi', item) },
  deleteProjectTransaction: { auth: true,  write: true, fn: (s, id) => deleteProjectRowById_(s, 'Transaksi', 'ID_Transaksi', id) },
  upsertInventoryItem:      { auth: true,  write: true, fn: (s, item) => upsertProjectRow_(s, 'Inventaris', 'ID_Inventaris', item) },
  deleteInventoryItem:      { auth: true,  write: true, fn: (s, id) => deleteProjectRowById_(s, 'Inventaris', 'ID_Inventaris', id) },
  saveProjectRab:           { auth: true,  write: true, fn: saveProjectRab_ },
  getPhotoData:             { auth: true,  fn: getPhotoData_ }
};

function handle_(req) {
  const action = String(req.action || '');
  const args = Array.isArray(req.args) ? req.args : [];
  const def = ACTIONS[action];
  if (!def) return { ok: false, code: 'NOT_FOUND', error: 'Aksi tidak dikenal: ' + action };

  // Lapis 1: perangkat harus sudah diaktivasi (kunci akses), berlaku untuk SEMUA aksi termasuk login
  if (!isValidAppKey_(req.appKey)) {
    return { ok: false, code: 'APP_KEY', error: 'Perangkat belum diaktivasi atau kode aktivasi sudah diganti.' };
  }

  let lock = null;
  try {
    let session = null;
    if (def.auth) {
      session = verifyToken_(req.token);
      if (!session) return { ok: false, code: 'AUTH', error: 'Sesi berakhir. Silakan login ulang.' };
      if (def.mgmt && !session.isMgmt) return { ok: false, code: 'FORBIDDEN', error: 'Akses khusus Direktur/Admin.' };
    }
    if (def.write) {
      lock = LockService.getScriptLock();
      lock.waitLock(20000);
    }
    const data = def.fn(session, ...args);
    return { ok: true, data: data };
  } catch (err) {
    const msg = (err && err.message) ? err.message : String(err);
    const code = msg.indexOf('FORBIDDEN:') === 0 ? 'FORBIDDEN' : 'ERROR';
    if (code === 'ERROR') console.error(action, msg, err && err.stack);
    else console.warn(action, msg);
    return { ok: false, code: code, error: msg.replace(/^FORBIDDEN:\s*/, '') };
  } finally {
    if (lock) {
      SpreadsheetApp.flush();
      lock.releaseLock();
    }
  }
}

function forbid_(msg) {
  throw new Error('FORBIDDEN: ' + (msg || 'Anda tidak memiliki akses ke data ini.'));
}

function assertProjectAccess_(session, projectId) {
  if (!projectId) throw new Error('ID proyek kosong.');
  if (session.isMgmt) return;
  if (String(session.user.ID_Proyek) !== String(projectId)) forbid_('Anda hanya dapat mengakses proyek tugas Anda.');
}

// ===========================================================================
// 3a. KUNCI AKSES PERANGKAT (aktivasi saat aplikasi pertama dibuka/diinstal)
//     Disimpan di Script Properties — tidak ada di kode, repo, maupun situs.
// ===========================================================================
function getAppKey_() {
  return PropertiesService.getScriptProperties().getProperty('APP_ACCESS_KEY') || '';
}

function newAppKey_() {
  const key = 'UPAK-' + Utilities.getUuid().replace(/-/g, '').toUpperCase().slice(0, 24);
  PropertiesService.getScriptProperties().setProperty('APP_ACCESS_KEY', key);
  return key;
}

function isValidAppKey_(given) {
  const key = getAppKey_();
  if (!key) return false; // belum dibuat -> semua ditolak sampai tampilkanKodeAktivasi() dijalankan
  if (typeof given !== 'string' || given.length !== key.length) return false;
  let diff = 0;
  for (let i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

function webAppUrl_() {
  try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; }
}

/** Kode aktivasi = "UPA1." + base64url({u: url web app, k: kunci}) — satu teks untuk ditempel di perangkat. */
function buildActivationCode_(url, key) {
  return 'UPA1.' + b64url_(JSON.stringify({ u: url, k: key }));
}

function getActivationInfo_(s) {
  return { key: getAppKey_(), url: webAppUrl_(), canRotate: s.role === 'DIREKTUR' };
}

function rotateAppKey_(s) {
  if (s.role !== 'DIREKTUR') forbid_('Hanya Direktur yang dapat mengganti kode aktivasi.');
  const key = newAppKey_();
  return { key: key, url: webAppUrl_() };
}

/**
 * Jalankan dari editor: membuat kunci (bila belum ada) dan mencetak KODE AKTIVASI di Execution log.
 * Kode ini dimasukkan sekali di setiap HP/laptop saat aplikasi pertama dibuka.
 */
function tampilkanKodeAktivasi() {
  const key = getAppKey_() || newAppKey_();
  // Dari editor, ScriptApp sering mengembalikan URL uji /dev (hanya bisa dibuka editor) -> jangan dipakai.
  const url = webAppUrl_();
  console.log('Kunci akses : ' + key);
  if (/\/exec$/.test(url)) {
    console.log('URL Web App : ' + url);
    console.log('KODE AKTIVASI (salin semua): ' + buildActivationCode_(url, key));
  } else {
    console.log('URL /exec tidak bisa dibaca dari editor. Aktivasi perangkat pertama dengan:');
    console.log('  1) tempel KUNCI AKSES di atas, 2) isi URL /exec dari Deploy > Manage deployments.');
    console.log('Setelah login Direktur/Admin: Master > Salin Kode Aktivasi menghasilkan kode lengkap.');
  }
}

/** Ganti kunci dari editor: semua perangkat wajib aktivasi ulang. */
function gantiKodeAktivasi() {
  newAppKey_();
  tampilkanKodeAktivasi();
}

// ===========================================================================
// 3b. TOKEN SESI (HMAC-SHA256, rahasia di Script Properties)
// ===========================================================================
function getSecret_() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('TOKEN_SECRET');
  if (!secret) {
    secret = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('TOKEN_SECRET', secret);
  }
  return secret;
}

function b64url_(bytesOrString) {
  return Utilities.base64EncodeWebSafe(bytesOrString).replace(/=+$/, '');
}

function sha256Short_(text) {
  return b64url_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8)).slice(0, 12);
}

function signToken_(user) {
  const payload = {
    u: String(user.ID_User),
    // fingerprint password: ganti password => semua token lama otomatis tidak berlaku
    v: sha256Short_(user.Password),
    e: Date.now() + CONFIG.TOKEN_TTL_HOURS * 3600 * 1000
  };
  const body = b64url_(JSON.stringify(payload));
  const sig = b64url_(Utilities.computeHmacSha256Signature(body, getSecret_()));
  return body + '.' + sig;
}

function verifyToken_(token) {
  if (!token || typeof token !== 'string' || token.indexOf('.') < 0) return null;
  const parts = token.split('.');
  const body = parts[0];
  const sig = parts[1];
  const expected = b64url_(Utilities.computeHmacSha256Signature(body, getSecret_()));
  if (sig !== expected) return null;
  let payload;
  try {
    const padded = body + '==='.slice((body.length + 3) % 4);
    payload = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(padded)).getDataAsString());
  } catch (e) {
    return null;
  }
  if (!payload || Date.now() > Number(payload.e)) return null;
  const user = readTable_('Users').find(u => String(u.ID_User) === String(payload.u));
  if (!user || sha256Short_(user.Password) !== payload.v) return null;
  const role = String(user.Role || 'PENGAWAS').toUpperCase();
  return { user: user, role: role, isMgmt: MGMT_ROLES.indexOf(role) >= 0 };
}

function publicUser_(user, includePassword) {
  const out = {
    ID_User: user.ID_User,
    Username: user.Username,
    Nama_Lengkap: user.Nama_Lengkap,
    Role: String(user.Role || 'PENGAWAS').toUpperCase(),
    ID_Proyek: user.ID_Proyek,
    Lokasi_Tugas: user.Lokasi_Tugas
  };
  if (includePassword) out.Password = user.Password;
  return out;
}

// ===========================================================================
// 4. AKSI: AUTH & MASTER
// ===========================================================================
function loginUser_(_s, username, password) {
  const uname = String(username || '').trim().toLowerCase();
  const cache = CacheService.getScriptCache();
  const failKey = 'loginfail_' + sha256Short_(uname);
  const fails = Number(cache.get(failKey) || 0);
  if (fails >= CONFIG.LOGIN_MAX_FAIL) {
    return { success: false, message: 'Terlalu banyak percobaan gagal. Coba lagi dalam 10 menit.' };
  }

  const found = readTable_('Users').find(u =>
    String(u.Username || '').trim().toLowerCase() === uname &&
    String(u.Password || '') !== '' &&
    String(u.Password) === String(password || '')
  );
  if (!found) {
    cache.put(failKey, String(fails + 1), CONFIG.LOGIN_LOCK_SECONDS);
    return { success: false, message: 'Username atau password tidak sesuai.' };
  }
  cache.remove(failKey);
  return { success: true, user: publicUser_(found, false), token: signToken_(found) };
}

function getMasterBootstrap_(s) {
  const proyek = readTable_('Proyek').map(stripProjectInternal_);
  if (s.isMgmt) {
    // Manajemen tetap bisa melihat password pengawas (fitur bawaan UI Master Akun)
    return {
      proyek: proyek,
      users: readTable_('Users').map(u => publicUser_(u, true))
    };
  }
  return {
    proyek: proyek.filter(p => String(p.ID_Proyek) === String(s.user.ID_Proyek)),
    users: [publicUser_(s.user, false)]
  };
}

function stripProjectInternal_(p) {
  return { ID_Proyek: p.ID_Proyek, Nama_Proyek: p.Nama_Proyek, Lokasi: p.Lokasi, Tanggal_Mulai: p.Tanggal_Mulai, Folder_ID: p.Folder_ID };
}

function getProjectBundle_(s, projectId) {
  assertProjectAccess_(s, projectId);
  const pid = String(projectId);
  const byProject = (name) => readTable_(name).filter(x => String(x.ID_Proyek) === pid);
  return {
    pekerja: byProject('Pekerja'),
    jurnal: byProject('Jurnal'),
    absensi: byProject('Absensi'),
    operasional: byProject('Operasional'),
    transaksi: byProject('Transaksi'),
    hutang: byProject('Hutang'),
    foto: byProject('Foto').map(photoForClient_),
    inventaris: byProject('Inventaris'),
    rab: readRab_(pid)
  };
}

function upsertProject_(s, proj) {
  if (!proj || !proj.ID_Proyek) throw new Error('Data proyek tidak lengkap.');
  const now = new Date().toISOString();
  const existing = readTable_('Proyek').find(p => String(p.ID_Proyek) === String(proj.ID_Proyek));
  const row = Object.assign({}, existing || { Dibuat: now }, {
    ID_Proyek: proj.ID_Proyek,
    Nama_Proyek: proj.Nama_Proyek,
    Lokasi: proj.Lokasi,
    Tanggal_Mulai: proj.Tanggal_Mulai,
    Diubah: now
  });
  // Buat / ganti nama folder Drive proyek
  const folder = getProjectFolder_(row, true);
  row.Folder_ID = folder.getId();
  upsertRow_('Proyek', 'ID_Proyek', row);
  return { success: true, proyek: stripProjectInternal_(row) };
}

function deleteProjectById_(s, projectId) {
  const pid = String(projectId);
  const proj = readTable_('Proyek').find(p => String(p.ID_Proyek) === pid);
  ['Pekerja', 'Jurnal', 'Absensi', 'Operasional', 'Transaksi', 'Hutang', 'Foto', 'Inventaris', 'RAB']
    .forEach(name => deleteWhere_(name, r => String(r.ID_Proyek) === pid));
  deleteWhere_('Proyek', r => String(r.ID_Proyek) === pid);
  deleteWhere_('Config', r => String(r.Key) === rabMetaKey_(pid));
  // Folder Drive dipindah ke Sampah (masih bisa dipulihkan 30 hari)
  if (proj && proj.Folder_ID) {
    try { DriveApp.getFolderById(proj.Folder_ID).setTrashed(true); } catch (e) { console.warn('Folder proyek tidak bisa dihapus', e); }
  }
  return { success: true };
}

function upsertSupervisorUser_(s, usr) {
  if (!usr || !usr.ID_User || !usr.Username || !usr.Password) throw new Error('Data akun tidak lengkap.');
  const users = readTable_('Users');
  const clash = users.find(u =>
    String(u.Username).trim().toLowerCase() === String(usr.Username).trim().toLowerCase() &&
    String(u.ID_User) !== String(usr.ID_User));
  if (clash) throw new Error('Username sudah digunakan.');
  const existing = users.find(u => String(u.ID_User) === String(usr.ID_User));
  if (existing && MGMT_ROLES.indexOf(String(existing.Role).toUpperCase()) >= 0) forbid_('Akun manajemen tidak dapat diubah dari form pengawas.');
  const row = Object.assign({}, existing || {}, usr, { Role: 'PENGAWAS', Diubah: new Date().toISOString() });
  upsertRow_('Users', 'ID_User', row);
  return { success: true, user: publicUser_(row, true) };
}

function deleteSupervisorUser_(s, userId) {
  const target = readTable_('Users').find(u => String(u.ID_User) === String(userId));
  if (!target) return { success: true };
  if (MGMT_ROLES.indexOf(String(target.Role).toUpperCase()) >= 0) forbid_('Akun Direktur/Admin tidak dapat dihapus dari aplikasi.');
  deleteWhere_('Users', r => String(r.ID_User) === String(userId));
  return { success: true };
}

/**
 * Pengawas : hanya boleh ganti password sendiri & wajib password lama.
 * Admin    : boleh ganti password pengawas/admin; password Direktur hanya jika tahu password lamanya.
 * Direktur : boleh ganti password siapa pun.
 * Ganti password diri sendiri selalu wajib password lama, kecuali lewat form inline manajemen.
 */
function updateUserPassword_(s, userId, newPassword, oldPassword) {
  const newPwd = String(newPassword || '').trim();
  if (newPwd.length < 4) throw new Error('Password baru minimal 4 karakter.');
  const users = readTable_('Users');
  const target = users.find(u => String(u.ID_User) === String(userId));
  if (!target) return { success: false, message: 'Akun tidak ditemukan.' };

  const isSelf = String(target.ID_User) === String(s.user.ID_User);
  const targetRole = String(target.Role).toUpperCase();
  const hasOld = oldPassword !== undefined && oldPassword !== null;
  if (!isSelf) {
    if (!s.isMgmt) forbid_();
    // Admin hanya boleh mengganti password Direktur bila mengetahui password lamanya
    if (s.role === 'ADMIN' && targetRole === 'DIREKTUR' && (!hasOld || String(oldPassword) !== String(target.Password))) {
      return { success: false, message: 'Password saat ini tidak sesuai.' };
    }
  } else {
    if (!s.isMgmt && !hasOld) return { success: false, message: 'Password saat ini wajib diisi.' };
    if (hasOld && String(oldPassword) !== String(target.Password)) return { success: false, message: 'Password saat ini tidak sesuai.' };
  }
  target.Password = newPwd;
  target.Diubah = new Date().toISOString();
  upsertRow_('Users', 'ID_User', target);
  // Token baru supaya sesi pengguna sendiri tetap aktif setelah ganti password
  return { success: true, token: isSelf ? signToken_(target) : null };
}

// ===========================================================================
// 5. AKSI: DATA PROYEK
// ===========================================================================
function upsertWorker_(s, wrk) {
  return upsertProjectRow_(s, 'Pekerja', 'ID_Pekerja', wrk);
}

function deleteWorker_(s, workerId) {
  return deleteProjectRowById_(s, 'Pekerja', 'ID_Pekerja', workerId);
}

function addProjectRow_(s, table, item) {
  if (!item) throw new Error('Data kosong.');
  assertProjectAccess_(s, item.ID_Proyek);
  appendRows_(table, [item]);
  return { success: true, item: item };
}

function upsertProjectRow_(s, table, key, item) {
  if (!item || !item[key]) throw new Error('Data tidak lengkap.');
  assertProjectAccess_(s, item.ID_Proyek);
  const existing = readTable_(table).find(r => String(r[key]) === String(item[key]));
  if (existing) assertProjectAccess_(s, existing.ID_Proyek); // cegah menimpa data proyek lain
  upsertRow_(table, key, item);
  return { success: true, item: item, worker: item };
}

function deleteProjectRowById_(s, table, key, id) {
  const existing = readTable_(table).find(r => String(r[key]) === String(id));
  if (!existing) return { success: true };
  assertProjectAccess_(s, existing.ID_Proyek);
  deleteWhere_(table, r => String(r[key]) === String(id));
  return { success: true };
}

function sameDay_(a, b) {
  return String(a).split('T')[0] === String(b).split('T')[0];
}

function saveDailyReportBundle_(s, bundle) {
  if (!bundle || !bundle.ID_Proyek || !bundle.Tanggal) throw new Error('Data laporan harian tidak lengkap.');
  assertProjectAccess_(s, bundle.ID_Proyek);
  const pid = String(bundle.ID_Proyek);
  const tgl = String(bundle.Tanggal).split('T')[0];
  const isDay = (r) => String(r.ID_Proyek) === pid && sameDay_(r.Tanggal, tgl);
  const forceProject = (arr) => (arr || []).map(x => Object.assign({}, x, { ID_Proyek: pid, Tanggal: tgl }));

  deleteWhere_('Jurnal', isDay);
  if (bundle.jurnal) appendRows_('Jurnal', forceProject([bundle.jurnal]));

  deleteWhere_('Absensi', isDay);
  appendRows_('Absensi', forceProject(bundle.absensi));

  deleteWhere_('Operasional', r => isDay(r) && r.Sumber === 'HARIAN');
  appendRows_('Operasional', forceProject(bundle.operasional));

  const savedPhotos = syncDailyPhotos_(pid, tgl, bundle.foto || []);
  return { success: true, foto: savedPhotos.map(photoForClient_) };
}

function deleteDailyReportByDate_(s, projectId, dateStr) {
  assertProjectAccess_(s, projectId);
  const pid = String(projectId);
  const isDay = (r) => String(r.ID_Proyek) === pid && sameDay_(r.Tanggal, dateStr);
  deleteWhere_('Jurnal', isDay);
  deleteWhere_('Absensi', isDay);
  deleteWhere_('Operasional', r => isDay(r) && r.Sumber === 'HARIAN');
  syncDailyPhotos_(pid, String(dateStr).split('T')[0], []);
  return { success: true };
}

// ---- RAB: item per baris di sheet RAB, meta (profit & catatan) di Config ----
function rabMetaKey_(pid) {
  return 'RAB_META::' + pid;
}

function readRab_(pid) {
  const items = readTable_('RAB')
    .filter(r => String(r.ID_Proyek) === String(pid))
    .map(r => ({
      no: String(r.No || ''),
      uraian: r.Uraian,
      volume: Number(r.Volume) || 0,
      satuan: r.Satuan,
      hargaSatuan: Number(r.Harga_Satuan) || 0,
      jumlah: Number(r.Jumlah) || 0
    }));
  const metaRow = readTable_('Config').find(r => r.Key === rabMetaKey_(pid));
  let meta = { profitPercent: 15, catatan: '' };
  if (metaRow) { try { meta = Object.assign(meta, JSON.parse(metaRow.Value)); } catch (e) {} }
  return { profitPercent: meta.profitPercent, catatan: meta.catatan, items: items };
}

function saveProjectRab_(s, projectId, rabObj) {
  assertProjectAccess_(s, projectId);
  const pid = String(projectId);
  const rab = rabObj || {};
  deleteWhere_('RAB', r => String(r.ID_Proyek) === pid);
  appendRows_('RAB', (rab.items || []).map(it => ({
    ID_Proyek: pid,
    No: it.no,
    Uraian: it.uraian,
    Volume: Number(it.volume) || 0,
    Satuan: it.satuan,
    Harga_Satuan: Number(it.hargaSatuan) || 0,
    Jumlah: Number(it.jumlah) || 0
  })));
  upsertRow_('Config', 'Key', {
    Key: rabMetaKey_(pid),
    Value: JSON.stringify({ profitPercent: Number(rab.profitPercent) || 0, catatan: rab.catatan || '' })
  });
  return { success: true, rab: readRab_(pid) };
}

// ===========================================================================
// 6. GOOGLE DRIVE — FOTO LAPANGAN
// ===========================================================================
function getRootFolder_() {
  return DriveApp.getFolderById(CONFIG.DRIVE_FOLDER_ID);
}

function getProjectFolder_(proj, renameIfNeeded) {
  const desiredName = (proj.ID_Proyek + ' - ' + (proj.Nama_Proyek || '')).trim();
  if (proj.Folder_ID) {
    try {
      const f = DriveApp.getFolderById(proj.Folder_ID);
      if (renameIfNeeded && f.getName() !== desiredName) f.setName(desiredName);
      return f;
    } catch (e) { /* folder hilang -> buat ulang */ }
  }
  return getRootFolder_().createFolder(desiredName);
}

function getPhotoFolder_(pid) {
  const proj = readTable_('Proyek').find(p => String(p.ID_Proyek) === String(pid));
  if (!proj) throw new Error('Proyek tidak ditemukan.');
  const projFolder = getProjectFolder_(proj, false);
  if (String(proj.Folder_ID) !== projFolder.getId()) {
    proj.Folder_ID = projFolder.getId();
    upsertRow_('Proyek', 'ID_Proyek', proj);
  }
  const it = projFolder.getFoldersByName(CONFIG.PHOTO_SUBFOLDER);
  return it.hasNext() ? it.next() : projFolder.createFolder(CONFIG.PHOTO_SUBFOLDER);
}

function photoDisplayUrl_(fileId) {
  return 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(fileId) + '&sz=w1600';
}

function photoForClient_(f) {
  return {
    ID_Foto: f.ID_Foto,
    ID_Proyek: f.ID_Proyek,
    Tanggal: f.Tanggal,
    Caption: f.Caption,
    File_ID: f.File_ID,
    Url: f.Url,
    DataUrl: f.File_ID ? photoDisplayUrl_(f.File_ID) : ''
  };
}

/** Samakan foto 1 hari: upload foto baru (data:), pertahankan yang lama, buang yang dihapus. */
function syncDailyPhotos_(pid, tgl, incoming) {
  const existing = readTable_('Foto').filter(f => String(f.ID_Proyek) === pid && sameDay_(f.Tanggal, tgl));
  const existingById = {};
  existing.forEach(f => { existingById[String(f.ID_Foto)] = f; });

  const result = [];
  const keepIds = {};
  let folder = null;

  incoming.forEach((p, idx) => {
    const id = String(p.ID_Foto || ('FTO-' + tgl + '-' + idx + '-' + Date.now()));
    const caption = p.Caption || ('Dokumentasi ' + (idx + 1));
    const dataUrl = String(p.DataUrl || '');
    if (dataUrl.indexOf('data:') === 0) {
      if (!folder) folder = getPhotoFolder_(pid);
      const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (!m) return;
      const mime = m[1];
      const ext = mime.indexOf('png') >= 0 ? 'png' : 'jpg';
      const blob = Utilities.newBlob(Utilities.base64Decode(m[2]), mime, tgl + '_' + id + '.' + ext);
      const file = folder.createFile(blob);
      file.setDescription(caption);
      if (CONFIG.SHARE_PHOTOS_BY_LINK) {
        try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) { console.warn('Gagal set sharing foto', e); }
      }
      // foto lama dengan ID sama (diganti) -> buang file lamanya
      if (existingById[id] && existingById[id].File_ID) trashFile_(existingById[id].File_ID);
      result.push({ ID_Foto: id, ID_Proyek: pid, Tanggal: tgl, Caption: caption, File_ID: file.getId(), Url: file.getUrl() });
      keepIds[id] = true;
    } else if (existingById[id]) {
      result.push(Object.assign({}, existingById[id], { Caption: caption }));
      keepIds[id] = true;
    }
  });

  existing.forEach(f => {
    if (!keepIds[String(f.ID_Foto)] && f.File_ID) trashFile_(f.File_ID);
  });

  deleteWhere_('Foto', f => String(f.ID_Proyek) === pid && sameDay_(f.Tanggal, tgl));
  appendRows_('Foto', result);
  return result;
}

function trashFile_(fileId) {
  try { DriveApp.getFileById(fileId).setTrashed(true); } catch (e) { console.warn('Gagal membuang file', fileId, e); }
}

/** Kembalikan foto sebagai data URL (dipakai saat membuat PDF agar gambar tidak diblok CORS). */
function getPhotoData_(s, fileIds) {
  const ids = (fileIds || []).slice(0, 60);
  const allowed = {};
  readTable_('Foto').forEach(f => {
    if (s.isMgmt || String(f.ID_Proyek) === String(s.user.ID_Proyek)) allowed[String(f.File_ID)] = true;
  });
  const out = {};
  ids.forEach(id => {
    if (!allowed[String(id)]) return;
    try {
      const blob = DriveApp.getFileById(id).getBlob();
      out[id] = 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
    } catch (e) { console.warn('Foto tidak bisa dibaca', id, e); }
  });
  return out;
}

// ===========================================================================
// 7. LAPISAN TABEL SPREADSHEET
// ===========================================================================
let SS_CACHE_ = null;
const TABLE_CACHE_ = {};

function getDbSpreadsheet() {
  if (!SS_CACHE_) SS_CACHE_ = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  return SS_CACHE_;
}

function getSheet_(name) {
  const ss = getDbSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    initHeaders_(sh, SCHEMA[name] || ['ID']);
  }
  return sh;
}

function styleHeader_(range) {
  range.setFontWeight('bold').setBackground('#1C1917').setFontColor('#E6D5AE');
}

function initHeaders_(sh, headers) {
  styleHeader_(sh.getRange(1, 1, 1, headers.length).setValues([headers]));
  sh.setFrozenRows(1);
  headers.forEach((h, i) => {
    if (TEXT_COLUMNS.indexOf(h) >= 0) sh.getRange(2, i + 1, sh.getMaxRows() - 1, 1).setNumberFormat('@');
  });
}

function getHeaders_(sh) {
  const lastCol = sh.getLastColumn();
  if (lastCol === 0) return [];
  return sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
}

/** Tambah kolom baru otomatis bila frontend mengirim field yang belum ada. */
function ensureHeaders_(sh, headers, keys) {
  const missing = keys.filter(k => k && k.charAt(0) !== '_' && headers.indexOf(k) < 0 && k !== 'DataUrl');
  if (missing.length === 0) return headers;
  const start = headers.length + 1;
  styleHeader_(sh.getRange(1, start, 1, missing.length).setValues([missing]));
  missing.forEach((h, i) => {
    if (TEXT_COLUMNS.indexOf(h) >= 0) sh.getRange(2, start + i, sh.getMaxRows() - 1, 1).setNumberFormat('@');
  });
  return headers.concat(missing);
}

function cellToValue_(header, v) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  if (JSON_COLUMNS.indexOf(header) >= 0) {
    if (v === '' || v === null) return [];
    try { return JSON.parse(v); } catch (e) { return []; }
  }
  if (TEXT_COLUMNS.indexOf(header) >= 0) return v === null ? '' : String(v);
  return v;
}

function valueToCell_(header, v) {
  if (v === undefined || v === null) return '';
  if (JSON_COLUMNS.indexOf(header) >= 0 || (typeof v === 'object' && !(v instanceof Date))) return JSON.stringify(v);
  if (TEXT_COLUMNS.indexOf(header) >= 0) return String(v);
  return v;
}

function readTable_(name) {
  if (TABLE_CACHE_[name]) return TABLE_CACHE_[name].map(r => Object.assign({}, r));
  const sh = getSheet_(name);
  const lastRow = sh.getLastRow();
  const headers = getHeaders_(sh);
  if (lastRow < 2 || headers.length === 0) { TABLE_CACHE_[name] = []; return []; }
  const values = sh.getRange(2, 1, lastRow - 1, headers.length).getValues();
  const rows = values
    .filter(row => row.some(c => c !== '' && c !== null))
    .map(row => {
      const o = {};
      headers.forEach((h, i) => { if (h) o[h] = cellToValue_(h, row[i]); });
      return o;
    });
  TABLE_CACHE_[name] = rows;
  return rows.map(r => Object.assign({}, r));
}

function invalidate_(name) {
  delete TABLE_CACHE_[name];
}

function appendRows_(name, objs) {
  if (!objs || objs.length === 0) return;
  const sh = getSheet_(name);
  let headers = getHeaders_(sh);
  const keys = {};
  objs.forEach(o => Object.keys(o).forEach(k => { keys[k] = true; }));
  headers = ensureHeaders_(sh, headers, Object.keys(keys));
  const rows = objs.map(o => headers.map(h => valueToCell_(h, o[h])));
  const startRow = sh.getLastRow() + 1;
  // Pastikan kolom teks tetap teks (mis. password "0123", tanggal "2026-01-05") walau melewati baris 1000
  headers.forEach((h, i) => {
    if (TEXT_COLUMNS.indexOf(h) >= 0) sh.getRange(startRow, i + 1, rows.length, 1).setNumberFormat('@');
  });
  sh.getRange(startRow, 1, rows.length, headers.length).setValues(rows);
  invalidate_(name);
}

function upsertRow_(name, key, obj) {
  const sh = getSheet_(name);
  const headers = ensureHeaders_(sh, getHeaders_(sh), Object.keys(obj));
  const keyIdx = headers.indexOf(key);
  const lastRow = sh.getLastRow();
  if (lastRow >= 2) {
    const ids = sh.getRange(2, keyIdx + 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(obj[key])) {
        const rowRange = sh.getRange(i + 2, 1, 1, headers.length);
        const current = rowRange.getValues()[0];
        const merged = headers.map((h, j) => (h in obj ? valueToCell_(h, obj[h]) : current[j]));
        rowRange.setValues([merged]);
        invalidate_(name);
        return;
      }
    }
  }
  appendRows_(name, [obj]);
}

/** Hapus baris yang memenuhi predikat (ditulis ulang sekaligus agar cepat & konsisten). */
function deleteWhere_(name, predicate) {
  const sh = getSheet_(name);
  const lastRow = sh.getLastRow();
  const headers = getHeaders_(sh);
  if (lastRow < 2 || headers.length === 0) return 0;
  const range = sh.getRange(2, 1, lastRow - 1, headers.length);
  const values = range.getValues();
  const keep = [];
  let removed = 0;
  values.forEach(row => {
    if (!row.some(c => c !== '' && c !== null)) return;
    const o = {};
    headers.forEach((h, i) => { o[h] = cellToValue_(h, row[i]); });
    if (predicate(o)) removed++;
    else keep.push(row);
  });
  if (removed === 0) return 0;
  range.clearContent();
  if (keep.length > 0) sh.getRange(2, 1, keep.length, headers.length).setValues(keep);
  invalidate_(name);
  return removed;
}

// ===========================================================================
// 8. SETUP & UTILITAS ADMIN (jalankan manual dari editor)
// ===========================================================================
/**
 * Jalankan SEKALI: membuat 12 sheet, header, dan akun awal Direktur & Admin.
 * Password acak dicetak di Execution log — catat lalu ganti dari aplikasi.
 */
function setupDatabase() {
  const ss = getDbSpreadsheet();
  Object.keys(SCHEMA).forEach(name => {
    const sh = ss.getSheetByName(name);
    if (!sh) initHeaders_(ss.insertSheet(name), SCHEMA[name]);
    else ensureHeaders_(sh, getHeaders_(sh), SCHEMA[name]);
  });
  const def = ss.getSheetByName('Sheet1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);

  const users = readTable_('Users');
  const seeds = [
    { ID_User: 'USR-DIR-01', Username: 'UPAKONTRAKTOR', Nama_Lengkap: 'Aprianto Akbar (Direktur)', Role: 'DIREKTUR' },
    { ID_User: 'USR-ADM-01', Username: 'ADMINUPA', Nama_Lengkap: 'Admin UPA Kontraktor', Role: 'ADMIN' }
  ];
  seeds.forEach(seed => {
    if (users.some(u => String(u.ID_User) === seed.ID_User)) {
      console.log('Akun sudah ada, dilewati: ' + seed.Username);
      return;
    }
    const pwd = Utilities.getUuid().replace(/-/g, '').slice(0, 10);
    appendRows_('Users', [Object.assign({}, seed, {
      Password: pwd, ID_Proyek: 'ALL', Lokasi_Tugas: 'Semua Proyek', Diubah: new Date().toISOString()
    })]);
    console.log('AKUN DIBUAT -> Username: ' + seed.Username + ' | Password awal: ' + pwd);
  });

  upsertRow_('Config', 'Key', { Key: 'APP_VERSION', Value: '1.0.0' });
  upsertRow_('Config', 'Key', { Key: 'SETUP_AT', Value: new Date().toISOString() });
  getSecret_();
  if (!getAppKey_()) newAppKey_();
  // Uji akses Drive (memicu izin otorisasi Drive)
  console.log('Folder Drive: ' + getRootFolder_().getName());
  console.log('Setup selesai. Lanjut: Deploy > New deployment > Web app, lalu jalankan tampilkanKodeAktivasi().');
}

/** Paksa semua orang login ulang (ganti rahasia token). */
function resetAllSessions() {
  PropertiesService.getScriptProperties().setProperty('TOKEN_SECRET', Utilities.getUuid() + Utilities.getUuid());
  console.log('Semua sesi direset.');
}
