// ── Firebase kurulumu ─────────────────────────────────────────────────────
// Firebase Console > Proje ayarları > Uygulamalar > Web uygulaması bölümünden
// firebaseConfig nesnesini kopyalayıp aşağıdaki alanlara yapıştırın.
// Firestore Database'i etkinleştirin ve Firebase Authentication içinde Anonymous
// sign-in yöntemini açın. Canlı kullanım öncesi Firestore Security Rules yazın;
// istemci uygulaması tek başına veritabanı erişimini güvenli hale getiremez.
const firebaseConfig = {
  apiKey: "AIzaSyDr4KeH6vbqy4GXzdk7TxfMI481SWi5BPg",
  authDomain: "hicaz-atolye.firebaseapp.com",
  projectId: "hicaz-atolye",
  storageBucket: "hicaz-atolye.firebasestorage.app",
  messagingSenderId: "954040163950",
  appId: "1:954040163950:web:9d63a01b59e7ebd498d07f",
  measurementId: "G-3S0TL3WZSM"
};

// Konum kontrolü etkin; atölye koordinatını sayfadaki konum düğmesiyle ayarlayın.
const MAX_MESAFE_METRE = 100;
const KONUM_KONTROLU_AKTIF = true;

const STORAGE_KEY = "hicazAtolye_v1";
const TEAM_ID = "hicaz-hyperloop";
const $ = (id) => document.getElementById(id);
const DEPARTMENTS = ["Yazılım", "Elektronik", "Mekanik"];
const state = { users: [], sessions: [], currentUserId: null, activeSessionId: null, location: null, departmentFilter: "Tümü", authMode: "register", db: null, auth: null, firestore: null, firebaseReady: false, checkBusy: false, timerHandle: null, toastHandle: null, writeQueue: Promise.resolve() };

const esc = (value = "") => String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const initials = (name = "") => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toLocaleUpperCase("tr-TR") || "HH";
const currentUser = () => state.users.find((user) => user.id === state.currentUserId) || null;
const canManageWorkshopLocation = (user = currentUser()) => Boolean(user && ["esma", "esma melike dolmuş"].includes(String(user.nameKey || user.name || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("tr-TR")));
const sessionStartMs = (session) => { const date = asDate(session?.startedAt); return date instanceof Date ? date.getTime() : NaN; };
const activeSessionFor = (userId) => {
  if (!userId) return null;
  const session = state.sessions.filter((item) => item.userId === userId && !item.endedAt && Number.isFinite(sessionStartMs(item))).sort((a, b) => sessionStartMs(b) - sessionStartMs(a))[0] || null;
  return session;
};
const activeSession = () => {
  const session = activeSessionFor(state.currentUserId);
  state.activeSessionId = session?.id || null;
  return session;
};
const asDate = (value) => { try { return value instanceof Date ? value : value?.toDate ? value.toDate() : new Date(value); } catch { return new Date(NaN); } };
const formatTime = (value) => { const date = asDate(value); return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("tr-TR", { hour: "2-digit", minute: "2-digit" }).format(date) : "--:--"; };
const durationMs = (session, now = Date.now()) => { const start = sessionStartMs(session); const end = session?.endedAt ? asDate(session.endedAt).getTime() : now; return Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : 0; };
const totalMs = (userId, now = Date.now()) => state.sessions.filter((session) => session.userId === userId).reduce((sum, session) => sum + durationMs(session, now), 0);
const prettyDuration = (ms) => { const seconds = ms > 0 ? Math.max(1, Math.ceil(ms / 1000)) : 0; return `${Math.floor(seconds / 3600)} sa ${Math.floor(seconds / 60) % 60} dk ${seconds % 60} sn`; };
const clockDuration = (ms) => { const seconds = Number.isFinite(ms) ? Math.floor(ms / 1000) : 0; return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((part) => String(part).padStart(2, "0")).join(":"); };

function readLocal() {
  try { const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"); state.users = Array.isArray(saved.users) ? saved.users : []; state.sessions = Array.isArray(saved.sessions) ? saved.sessions : []; state.currentUserId = saved.currentUserId || null; state.activeSessionId = saved.activeSessionId || null; state.location = saved.location || null; }
  catch { state.users = []; state.sessions = []; state.currentUserId = null; state.activeSessionId = null; }
}
function saveLocal() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ users: state.users, sessions: state.sessions, currentUserId: state.currentUserId, activeSessionId: state.activeSessionId, location: state.location })); }
  catch (error) { console.warn("Yerel kayıt yapılamadı; Firestore bağlantısı kullanılacak.", error); }
}
function mergeRemoteUsers(remoteUsers) {
  const remoteIds = new Set(remoteUsers.map((user) => user.id));
  const localOnly = state.users.filter((user) => !remoteIds.has(user.id));
  state.users = [...remoteUsers, ...localOnly];
  saveLocal();
  localOnly.forEach((user) => saveUser(user));
}
function mergeRemoteSessions(remoteSessions) {
  const localById = new Map(state.sessions.map((session) => [session.id, session]));
  const remoteIds = new Set(remoteSessions.map((session) => session.id));
  const sessionsToSync = [];
  const merged = remoteSessions.map((remote) => {
    const local = localById.get(remote.id);
    if (!local) return remote;
    const localEnd = local.endedAt ? asDate(local.endedAt).getTime() : 0;
    const remoteEnd = remote.endedAt ? asDate(remote.endedAt).getTime() : 0;
    if (localEnd > remoteEnd) { sessionsToSync.push(local); return { ...remote, endedAt: local.endedAt }; }
    return { ...local, ...remote };
  });
  const localOnly = state.sessions.filter((session) => !remoteIds.has(session.id));
  sessionsToSync.push(...localOnly);
  state.sessions = [...merged, ...localOnly].sort((a, b) => asDate(b.startedAt) - asDate(a.startedAt));
  saveLocal();
  sessionsToSync.forEach((session) => saveSession(session));
}
function enqueueWrite(operation) {
  state.writeQueue = state.writeQueue.then(operation).catch((error) => { console.warn("Firestore eşitlemesi ertelendi; yerel kayıt korunuyor.", error); setSync("offline", "Cihazda kayıtlı"); });
  return state.writeQueue;
}
function setSync(kind, text) { const el = $("syncStatus"); el.className = `cloud-status ${kind || ""}`; el.lastElementChild.textContent = text; }
function toast(message, error = false) { const el = $("toast"); el.textContent = message; el.className = `toast show${error ? " error" : ""}`; clearTimeout(state.toastHandle); state.toastHandle = setTimeout(() => { el.className = "toast"; }, 2800); }

async function connectFirebase() {
  if (!firebaseConfig.apiKey || !firebaseConfig.projectId || !firebaseConfig.appId) { setSync("offline", "Yerel önizleme"); return; }
  try {
    const [appSdk, dbSdk, authSdk] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js")
    ]);
    state.firestore = { ...dbSdk, ...authSdk };
    const app = appSdk.initializeApp(firebaseConfig);
    state.db = dbSdk.getFirestore(app);
    state.auth = authSdk.getAuth(app);
    await authSdk.signInAnonymously(state.auth);
    state.firebaseReady = true;
    setSync("", "Firestore'a bağlı");
    const { collection, query, onSnapshot, orderBy } = dbSdk;
    onSnapshot(query(collection(state.db, "teams", TEAM_ID, "users"), orderBy("name")), (snapshot) => {
      mergeRemoteUsers(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      reconcileCurrentUser(); render();
    }, (error) => { console.error(error); setSync("error", "Firestore erişim hatası"); });
    onSnapshot(query(collection(state.db, "teams", TEAM_ID, "sessions"), orderBy("startedAt", "desc")), (snapshot) => {
      mergeRemoteSessions(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      reconcileCurrentUser(); render();
    }, (error) => { console.error(error); setSync("error", "Firestore erişim hatası"); });
    const locationRef = dbSdk.doc(state.db, "teams", TEAM_ID, "settings", "location");
    dbSdk.onSnapshot(locationRef, (snapshot) => {
      if (snapshot.exists()) { state.location = snapshot.data(); saveLocal(); render(); }
      else if (state.location) saveLocation(state.location, false);
    }, (error) => console.error("Konum ayarı okunamadı", error));
  } catch (error) { console.warn("Firebase bağlantısı yok; yerel kayıt kullanılacak.", error); state.firebaseReady = false; setSync("offline", "Cihazda kayıtlı"); }
}
function reconcileCurrentUser() {
  if (state.currentUserId && !state.users.some((user) => user.id === state.currentUserId) && state.firebaseReady) {
    // İlk Firestore anlık görüntüsü henüz gelmediyse hatırlanan hesap korunur.
    if (state.users.length) { state.currentUserId = null; state.activeSessionId = null; saveLocal(); }
  }
  if (state.currentUserId) activeSession();
}
function dbCollection(type) { return state.firestore.collection(state.db, "teams", TEAM_ID, type); }
function saveUser(user) {
  if (!state.firebaseReady) { saveLocal(); return Promise.resolve(); }
  const { doc, setDoc } = state.firestore;
  return enqueueWrite(() => setDoc(doc(dbCollection("users"), user.id), { name: user.name, nameKey: user.nameKey, department: user.department, pinHash: user.pinHash, createdAt: user.createdAt }, { merge: true }));
}
function saveSession(session) {
  if (!state.firebaseReady) { saveLocal(); return Promise.resolve(); }
  const { doc, setDoc } = state.firestore;
  const data = { userId: session.userId, startedAt: asDate(session.startedAt) };
  if (session.endedAt) data.endedAt = asDate(session.endedAt);
  return setDoc(doc(dbCollection("sessions"), session.id), data, { merge: true }).then(() => { setSync("", "Firestore'a bağlı"); return true; }).catch((error) => { console.warn("Oturum cihazda kayıtlı; Firestore eşitlemesi yapılamadı.", error); setSync("offline", "Cihazda kayıtlı"); saveLocal(); return false; });
}
function saveLocation(location, notify = true) {
  state.location = location; saveLocal(); render();
  if (!state.firebaseReady) { if (notify) toast("Atölye konumu bu cihazda kaydedildi."); return Promise.resolve(); }
  const { doc, setDoc } = state.firestore;
  return setDoc(doc(state.db, "teams", TEAM_ID, "settings", "location"), location, { merge: true }).then(() => { if (notify) toast("Atölye konumu Firestore'a kaydedildi."); }).catch((error) => { console.error("Konum ayarı kaydedilemedi", error); setSync("error", "Konum eşitlenemedi"); if (notify) toast("Konum bu cihazda kaydedildi; Firestore eşitlemesi başarısız oldu.", true); });
}

async function hashPin(pin) {
  if (crypto?.subtle) { const bytes = new TextEncoder().encode(`${TEAM_ID}:${pin}`); const digest = await crypto.subtle.digest("SHA-256", bytes); return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join(""); }
  // Dosya:// üzerinden açılan yerel önizlemede Web Crypto kullanılamayabilir.
  let hash = 2166136261; for (const char of `${TEAM_ID}:${pin}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619); return `local-${(hash >>> 0).toString(16)}`;
}
function switchMode(mode) {
  state.authMode = mode; const isRegister = mode === "register";
  $("authTitle").innerHTML = isRegister ? "Takıma hoş geldin<span>.</span>" : "Tekrar hoş geldin<span>.</span>";
  $("authDescription").textContent = isRegister ? "Atölye takibini başlatmak için bilgilerini gir." : "Hesabına devam etmek için adını ve PIN'ini gir.";
  $("nameLabel").hidden = false; $("fullName").hidden = false; $("nameLabel").textContent = isRegister ? "Ad Soyad" : "Kayıtlı Ad Soyad"; $("fullName").placeholder = isRegister ? "Örn. Deniz Yılmaz" : "Kayıtta kullandığın ad soyad"; $("departmentLabel").hidden = !isRegister; $("department").hidden = !isRegister;
  $("pinHint").textContent = isRegister ? "PIN'ini yalnızca kendi cihazında hatırla." : "Kayıtlı adını ve 4 haneli PIN'ini kullan.";
  $("authSubmit").innerHTML = isRegister ? 'Hesap oluştur <span>→</span>' : 'Giriş yap <span>→</span>';
  document.querySelectorAll(".auth-tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.mode === mode)); $("formError").textContent = "";
}
function openAuth(mode = "register", canClose = false) { switchMode(mode); $("modalClose").hidden = !canClose; $("authModal").hidden = false; setTimeout(() => $(mode === "register" ? "fullName" : "pin").focus(), 50); }
function closeAuth() { if (currentUser()) $("authModal").hidden = true; }
async function handleAuth(event) {
  event.preventDefault(); const pin = $("pin").value.trim(); const errorEl = $("formError"); errorEl.textContent = "";
  if (!/^\d{4}$/.test(pin)) { errorEl.textContent = "PIN 4 rakamdan oluşmalı."; return; }
  const button = $("authSubmit"); button.disabled = true;
  try {
    const pinHash = await hashPin(pin);
    if (state.authMode === "register") {
      const name = $("fullName").value.trim().replace(/\s+/g, " "); const department = $("department").value;
      if (name.length < 3) { errorEl.textContent = "Lütfen adını ve soyadını yaz."; return; }
      if (!DEPARTMENTS.includes(department)) { errorEl.textContent = "Lütfen geçerli bir birim seç."; return; }
      if (state.users.some((user) => user.nameKey === name.toLocaleLowerCase("tr-TR"))) { errorEl.textContent = "Bu isimle kayıt var. Giriş yap sekmesini kullan."; return; }
      const user = { id: crypto.randomUUID ? crypto.randomUUID() : `u-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`, name, nameKey: name.toLocaleLowerCase("tr-TR"), department, pinHash, createdAt: new Date().toISOString() };
      state.users.push(user); state.currentUserId = user.id; state.activeSessionId = null; saveLocal(); await saveUser(user); toast(`Hoş geldin, ${name.split(" ")[0]}!`);
    } else {
      const nameKey = $("fullName").value.trim().replace(/\s+/g, " ").toLocaleLowerCase("tr-TR");
      const user = state.users.find((item) => item.nameKey === nameKey && item.pinHash === pinHash);
      if (!user) { errorEl.textContent = "Ad, PIN veya bağlantı bilgisi eşleşmedi."; return; }
      state.currentUserId = user.id; const session = state.sessions.find((item) => item.userId === user.id && !item.endedAt); state.activeSessionId = session?.id || null; saveLocal(); toast(`Tekrar hoş geldin, ${user.name.split(" ")[0]}!`);
    }
    $("authModal").hidden = true; $("authForm").reset(); render();
  } catch (error) { console.error(error); errorEl.textContent = "İşlem tamamlanamadı. Bağlantını kontrol edip yeniden dene."; }
  finally { button.disabled = false; }
}

function distanceMeters(lat1, lon1, lat2, lon2) { const rad = (n) => n * Math.PI / 180; const dLat = rad(lat2 - lat1); const dLon = rad(lon2 - lon1); const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2; return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)); }
function setWorkshopLocation() {
  const user = currentUser();
  if (!canManageWorkshopLocation(user)) { toast("Atölye konumunu yalnızca Esma güncelleyebilir.", true); return; }
  if (!navigator.geolocation) { toast("Bu tarayıcı konum bilgisini desteklemiyor.", true); return; }
  const button = $("setLocationButton"); button.disabled = true; button.textContent = "Konum alınıyor…";
  navigator.geolocation.getCurrentPosition((position) => {
    if (state.currentUserId !== user.id || !canManageWorkshopLocation()) { button.disabled = false; render(); return; }
    saveLocation({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: Math.round(position.coords.accuracy), updatedAt: new Date().toISOString() });
    button.disabled = false;
  }, (error) => {
    button.disabled = false; button.textContent = "Şu Anki Konumumu Atölye Olarak Ayarla";
    const message = error.code === error.PERMISSION_DENIED ? "Konum izni verilmedi. Tarayıcı ayarlarından konum iznini aç." : "GPS konumu alınamadı. HTTPS bağlantısı ve cihaz konumunu kontrol et.";
    toast(message, true);
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
}
function checkLocation() {
  if (!KONUM_KONTROLU_AKTIF) return Promise.resolve(true);
  if (!state.location || !Number.isFinite(Number(state.location.latitude)) || !Number.isFinite(Number(state.location.longitude))) { toast("Atölye merkezi ayarlı değil; bu oturumda konum doğrulaması uygulanmıyor."); return Promise.resolve(true); }
  if (!navigator.geolocation) { toast("Bu cihaz konum bilgisini desteklemiyor.", true); return Promise.resolve(false); }
  return new Promise((resolve) => navigator.geolocation.getCurrentPosition((position) => {
    const distance = distanceMeters(position.coords.latitude, position.coords.longitude, Number(state.location.latitude), Number(state.location.longitude));
    if (distance > MAX_MESAFE_METRE) { toast(`Atölye konumunda değilsiniz (${Math.round(distance)} m). Giriş engellendi.`, true); resolve(false); }
    else resolve(true);
  }, () => { toast("Konum alınamadı. Konum iznini kontrol et.", true); resolve(false); }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 }));
}
function signOut() {
  state.currentUserId = null; state.activeSessionId = null; saveLocal(); render();
  openAuth(state.users.length ? "login" : "register"); toast("Hesaptan çıkış yapıldı.");
}
async function toggleCheck() {
  if (state.checkBusy) return;
  const user = currentUser();
  if (!user) { openAuth("register"); return; }
  const button = $("checkButton");
  state.checkBusy = true; button.disabled = true;
  try {
    const openSession = activeSession();
    if (openSession) {
      const sessionsToClose = [openSession];
      const closedAt = Date.now();
      openSession.endedAt = Math.max(closedAt, sessionStartMs(openSession) + 1000);
      state.activeSessionId = null; saveLocal(); render();
      toast("Çıkış yapıldı. Çalışma süren kaydedildi.");
      await Promise.all(sessionsToClose.map((session) => saveSession(session)));
      return;
    }
    if (!(await checkLocation())) return;
    const session = { id: crypto.randomUUID ? crypto.randomUUID() : `s-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`, userId: user.id, startedAt: Date.now(), endedAt: null };
    state.sessions.unshift(session); state.activeSessionId = session.id; saveLocal(); render();
    toast("Atölye girişin kaydedildi. Kolay gelsin!");
    await saveSession(session);
  } catch (error) {
    console.warn("Oturum yerel kaydıyla sürdürüldü.", error);
    saveLocal();
    setSync("offline", "Cihazda kayıtlı");
  } finally {
    state.checkBusy = false; button.disabled = false; render();
  }
}

function renderActive() {
  const active = state.sessions.filter((session) => !session.endedAt && state.users.some((user) => user.id === session.userId && (state.departmentFilter === "Tümü" || user.department === state.departmentFilter))).sort((a, b) => asDate(a.startedAt) - asDate(b.startedAt));
  $("activeCount").textContent = String(active.length); $("activeCountLabel").textContent = `${active.length} KİŞİ`;
  if (!active.length) { const message = state.departmentFilter === "Tümü" ? "Şimdilik atölyede kimse yok" : `${state.departmentFilter} biriminden şu an atölyede kimse yok`; $("activeList").innerHTML = `<div class="empty-state"><span class="empty-icon">⌁</span><strong>${esc(message)}</strong><p>İlk giriş yapan sen olabilirsin.</p></div>`; return; }
  $("activeList").innerHTML = active.map((session) => { const user = state.users.find((person) => person.id === session.userId); return `<div class="member-row"><div class="member-identity"><span class="member-avatar">${esc(initials(user.name))}</span><span><span class="member-name">${esc(user.name)}</span><span class="member-dept">${esc(user.department)}</span></span></div><span class="entry-time">Giriş ${formatTime(session.startedAt)}</span><span class="elapsed-pill">${clockDuration(durationMs(session))}</span></div>`; }).join("");
}
function renderRanking(now) {
  const filteredUsers = state.users.filter((user) => state.departmentFilter === "Tümü" || user.department === state.departmentFilter);
  const totals = filteredUsers.map((user) => ({ user, total: totalMs(user.id, now) })).sort((a, b) => b.total - a.total || a.user.name.localeCompare(b.user.name, "tr"));
  $("rankingDescription").textContent = state.departmentFilter === "Tümü" ? "Toplam atölye süresine göre" : `${state.departmentFilter} birimi · toplam atölye süresi`;
  if (!filteredUsers.length) { $("rankingList").innerHTML = `<div class="empty-state"><span class="empty-icon">✳</span><strong>${state.departmentFilter === "Tümü" ? "Henüz takım üyesi yok" : `${esc(state.departmentFilter)} biriminde üye yok`}</strong><p>Üyeler kaydolduğunda sıralamada görünür.</p></div>`; return; }
  $("rankingList").innerHTML = totals.map(({ user, total }, index) => `<div class="rank-row"><span class="rank-position">${index + 1}</span><div class="member-identity"><span class="member-avatar">${esc(initials(user.name))}</span><span><span class="member-name">${esc(user.name)}</span><span class="member-dept">${esc(user.department)}</span></span></div><span class="rank-value">${prettyDuration(total)}</span></div>`).join("");
}
function renderDepartmentRanking(now) {
  const medals = ["🥇", "🥈", "🥉"];
  const rows = DEPARTMENTS.map((department) => {
    const members = state.users.filter((user) => user.department === department);
    return { department, members: members.length, total: members.reduce((sum, user) => sum + totalMs(user.id, now), 0) };
  }).sort((a, b) => b.total - a.total || a.department.localeCompare(b.department, "tr"));
  $("departmentRankingList").innerHTML = rows.map((row, index) => `<button type="button" class="department-rank-row${state.departmentFilter === row.department ? " filtered" : ""}" data-department="${esc(row.department)}" aria-label="${index + 1}. sırada ${esc(row.department)}, ${prettyDuration(row.total)}, ${row.members} üye; kişi sıralamasını filtrele"><span class="department-rank-number">${index + 1}.</span><span class="department-rank-medal" aria-hidden="true">${medals[index] || ""}</span><span class="department-rank-name">${esc(row.department)}</span><strong class="department-rank-time">${prettyDuration(row.total)}</strong><span class="department-rank-members">${row.members} üye</span></button>`).join("");
}
function renderDepartmentSummary(now) {
  const medals = ["🥇", "🥈", "🥉"];
  const rows = DEPARTMENTS.map((department) => {
    const members = state.users.filter((user) => user.department === department);
    const total = members.reduce((sum, user) => sum + totalMs(user.id, now), 0);
    return { department, members: members.length, total };
  }).sort((a, b) => b.total - a.total || a.department.localeCompare(b.department, "tr"));
  $("departmentSummary").innerHTML = rows.map((row, index) => {
    const selected = state.departmentFilter === row.department;
    return `<button type="button" class="department-total${selected ? " selected" : ""}" data-department="${esc(row.department)}" aria-pressed="${selected}" aria-label="${index + 1}. sırada ${esc(row.department)}, ${prettyDuration(row.total)}, ${row.members} üye; filtrele"><span class="department-total-rank"><span aria-hidden="true">${medals[index] || ""}</span><b>${index + 1}.</b></span><span class="department-total-name">${esc(row.department)}</span><strong>${prettyDuration(row.total)}</strong><small>${row.members} takım üyesi · filtrele</small></button>`;
  }).join("");
}
function setDepartmentFilter(department) {
  state.departmentFilter = department;
  document.querySelectorAll(".department-filter").forEach((button) => {
    const selected = button.dataset.department === department;
    button.classList.toggle("active", selected); button.setAttribute("aria-pressed", String(selected));
  });
  const now = Date.now(); renderDepartmentSummary(now); renderActive(); renderDepartmentRanking(now); renderRanking(now);
}
function render() {
  const user = currentUser(); const session = activeSession(); const now = Date.now(); const activeCard = $("checkCard");
  if (user) {
    $("headerName").textContent = user.name.split(" ")[0]; $("avatarInitials").textContent = initials(user.name); $("greeting").innerHTML = `Merhaba, ${esc(user.name.split(" ")[0])}<span>.</span>`; $("welcomeSub").textContent = `${user.department} birimi · Bugünkü çalışmana hoş geldin.`; $("departmentPill").textContent = user.department.toLocaleUpperCase("tr-TR");
  } else { $("headerName").textContent = "Misafir"; $("avatarInitials").textContent = "HH"; $("greeting").innerHTML = `Merhaba<span>.</span>`; $("welcomeSub").textContent = "Atölye çalışmalarını takip etmeye hazır mısın?"; $("departmentPill").textContent = "BİRİMİN"; }
  const isCheckedIn = Boolean(session);
  $("buttonIcon").textContent = isCheckedIn ? "↙" : "↗";
  $("buttonText").textContent = isCheckedIn ? "Atölyeden Çıkış Yap" : "Atölyeye Giriş Yap";
  if (isCheckedIn) {
    activeCard.classList.add("is-active"); $("statusKicker").textContent = "ATÖLYEDE GEÇEN SÜRE"; $("statusTitle").textContent = "Atölyedesin, kolay gelsin!"; $("statusDetail").textContent = `Giriş saatin ${formatTime(session.startedAt)} · Süren canlı olarak sayılıyor`; $("timer").innerHTML = clockDuration(durationMs(session, now)).replaceAll(":", "<span>:</span>"); $("timerCaption").innerHTML = "SAAT&nbsp;&nbsp;&nbsp; DAKİKA&nbsp;&nbsp;&nbsp; SANİYE"; $("lastAction").textContent = `Giriş: ${formatTime(session.startedAt)}`;
  } else {
    activeCard.classList.remove("is-active"); $("statusKicker").textContent = "ATÖLYE DURUMUN"; $("statusTitle").textContent = user ? "Şu an atölyede değilsin" : "Henüz giriş yapmadın"; $("statusDetail").textContent = user ? "Hazır olduğunda giriş yaparak süreni başlat." : "Hazır olduğunda giriş yaparak süreni başlat."; $("timer").innerHTML = "00<span>:</span>00<span>:</span>00"; $("timerCaption").innerHTML = "SAAT&nbsp;&nbsp;&nbsp; DAKİKA&nbsp;&nbsp;&nbsp; SANİYE"; $("lastAction").textContent = user ? "Bugünkü çalışmanı takip et" : "Giriş yapmak için dokun";
  }
  const total = user ? totalMs(user.id, now) : 0; $("totalTime").textContent = prettyDuration(total);
  const today = new Date(); today.setHours(0, 0, 0, 0); const todays = user ? state.sessions.filter((item) => item.userId === user.id && asDate(item.startedAt) >= today).reduce((sum, item) => sum + durationMs(item, now), 0) : 0; $("todayTime").textContent = prettyDuration(todays);
  $("todayDate").textContent = new Intl.DateTimeFormat("tr-TR", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
  $("locationText").textContent = state.location ? `Kayıtlı · ±${Number(state.location.accuracy || 0)} m GPS doğruluğu` : "Önce atölye GPS konumunu ayarla"; $("locationState").textContent = state.location ? `${MAX_MESAFE_METRE} M SINIR` : "KONUM GEREKLİ";
  $("setLocationButton").hidden = !canManageWorkshopLocation(user);
  $("setLocationButton").disabled = !canManageWorkshopLocation(user);
  $("setLocationButton").textContent = state.location ? "Atölye Konumunu Güncelle" : "Şu Anki Konumumu Atölye Olarak Ayarla";
  $("accountSignOut").hidden = !user;
  renderDepartmentSummary(now); renderActive(); renderDepartmentRanking(now); renderRanking(now);
}
function setTheme(theme) { document.body.classList.toggle("light", theme === "light"); $("themeIcon").textContent = theme === "light" ? "☼" : "☾"; localStorage.setItem("hicazTheme", theme); }
function setTab(panelId) {
  for (const button of document.querySelectorAll(".tab")) { const selected = button.dataset.tab === panelId; button.classList.toggle("active", selected); button.setAttribute("aria-selected", String(selected)); }
  $("activePanel").hidden = panelId !== "activePanel"; $("rankingPanel").hidden = panelId !== "rankingPanel";
}
function setRankingView(view) {
  const people = view === "people";
  $("departmentRankView").hidden = people; $("peopleRankView").hidden = !people;
  $("departmentRankTab").classList.toggle("active", !people); $("departmentRankTab").setAttribute("aria-selected", String(!people));
  $("peopleRankTab").classList.toggle("active", people); $("peopleRankTab").setAttribute("aria-selected", String(people));
}
function boot() {
  readLocal(); setTheme(localStorage.getItem("hicazTheme") || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));
  $("authForm").addEventListener("submit", handleAuth); $("checkButton").addEventListener("click", toggleCheck); $("themeToggle").addEventListener("click", () => setTheme(document.body.classList.contains("light") ? "dark" : "light")); $("modalClose").addEventListener("click", closeAuth);
  document.querySelectorAll(".auth-tab").forEach((tab) => tab.addEventListener("click", () => switchMode(tab.dataset.mode)));
  document.querySelectorAll(".tab").forEach((tab) => tab.addEventListener("click", () => setTab(tab.dataset.tab)));
  document.querySelectorAll(".ranking-switch-button").forEach((button) => button.addEventListener("click", () => setRankingView(button.dataset.rankingView)));
  $("departmentRankingList").addEventListener("click", (event) => { const row = event.target.closest(".department-rank-row"); if (row) { setDepartmentFilter(row.dataset.department); setRankingView("people"); } });
  document.querySelectorAll(".department-filter").forEach((button) => button.addEventListener("click", () => setDepartmentFilter(button.dataset.department)));
  $("departmentSummary").addEventListener("click", (event) => { const card = event.target.closest(".department-total"); if (card) setDepartmentFilter(card.dataset.department); });
  $("profileButton").addEventListener("click", () => openAuth(state.users.length ? "login" : "register", true));
  $("accountSignOut").addEventListener("click", signOut);
  $("setLocationButton").addEventListener("click", setWorkshopLocation);
  $("fullName").addEventListener("input", (event) => { if (state.authMode === "login") event.currentTarget.value = event.currentTarget.value.slice(0, 60); });
  $("pin").addEventListener("input", (event) => { event.currentTarget.value = event.currentTarget.value.replace(/\D/g, "").slice(0, 4); });
  $("todayDate").textContent = new Intl.DateTimeFormat("tr-TR", { weekday: "long", day: "numeric", month: "long" }).format(new Date()); render(); state.timerHandle = setInterval(render, 1000);
  const cached = currentUser(); if (!cached) openAuth(state.users.length ? "login" : "register"); else { $("authModal").hidden = true; }
  connectFirebase();
}
boot();
