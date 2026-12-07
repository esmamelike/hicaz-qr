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
const WORKSHOP_QR_TOKEN = "hicaz-hyperloop";
const SESSION_RESET_VERSION = "qr-location-session-reset-v2";
const LOCATION_CHECK_INTERVAL_MS = 30000;

const STORAGE_KEY = "hicazAtolye_v1";
const DEVICE_ID_KEY = "hicazAtolye_deviceId";
const TEAM_ID = "hicaz-hyperloop";
const $ = (id) => document.getElementById(id);
const DEPARTMENTS = ["Yazılım", "Elektronik", "Mekanik"];
const state = { users: [], sessions: [], currentUserId: null, rememberMe: true, deviceOwnerId: null, deviceId: null, knownRemoteUserIds: new Set(), knownRemoteSessionIds: new Set(), deletedUserIds: new Set(), deletedSessionIds: new Set(), pendingUserDeletes: new Set(), pendingSessionDeletes: new Set(), pendingUserWrites: new Set(), userIdAliases: {}, activeSessionId: null, location: null, locationReady: false, lastLocationCheckAt: 0, outsideLocationSamples: 0, lastLocationErrorAt: 0, departmentFilter: "Tümü", authMode: "register", db: null, auth: null, firestore: null, firebaseReady: false, usersSnapshotReady: false, sessionsSnapshotReady: false, sessionResetReady: false, sessionResetVersion: null, sessionResetPromise: null, cleanupPromise: null, checkBusy: false, locationCheckBusy: false, qrEntryPending: false, timerHandle: null, locationMonitorHandle: null, toastHandle: null, writeQueue: Promise.resolve() };
state.managerUsers = [];
state.managerRefreshPromise = null;
state.managerRefreshError = "";
state.managerLastRefresh = 0;
const RETIRED_USER_IDS = ["57275721-4ce6-4b23-b78a-57741027f086", "a5cff2a2-f789-42a1-bf22-afca68f4d242"];
const PRESERVED_PROFILE_IDS = ["7a5d69de-8e16-40fe-8511-acf5e7f78d8f", "c5963261-3840-49a4-922a-d559d024d1a9", "308bcf06-9084-4c9b-97e9-814941520829"];
const FOUNDER_PROFILE_IDS = ["7a5d69de-8e16-40fe-8511-acf5e7f78d8f", "c5963261-3840-49a4-922a-d559d024d1a9"];

const esc = (value = "") => String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const initials = (name = "") => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toLocaleUpperCase("tr-TR") || "HH";
const currentUser = () => state.users.find((user) => user.id === state.currentUserId) || null;
const canManageWorkshopLocation = (user = currentUser()) => Boolean(user && normalizedProfileName(user) === "esma melike dolmus" && FOUNDER_PROFILE_IDS.includes(user.id));
const normalizeName = (value) => String(value || "").normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("tr-TR").normalize("NFD").replace(/\p{M}/gu, "").replace(/ı/g, "i");
const cleanDisplayName = (value) => String(value || "").normalize("NFKC").trim().replace(/\s+/gu, " ");
const stableUserDocumentId = (nameKey) => `member-${[...new TextEncoder().encode(normalizeName(nameKey))].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
const normalizedProfileName = (user) => normalizeName(user?.nameKey || user?.name || "");
const displayProfileName = (user) => { const name = cleanDisplayName(user?.name); if (!name) return ""; const key = normalizedProfileName(user); return normalizeName(name) === key ? name : cleanDisplayName(user?.nameKey).replace(/(^|\s)\p{L}/gu, (match) => match.toLocaleUpperCase("tr-TR")); };
const canonicalUserId = (id) => { const seen = new Set(); let current = id; while (state.userIdAliases[current] && !seen.has(current)) { seen.add(current); current = state.userIdAliases[current]; } return current; };
const uniqueUsers = (users = state.users) => { const seen = new Set(); return users.filter((user) => { const keys = [user.id && `id:${user.id}`, normalizedProfileName(user) && `name:${normalizedProfileName(user)}`].filter(Boolean); if (keys.some((key) => seen.has(key))) return false; keys.forEach((key) => seen.add(key)); return true; }); };
const memberSessionId = (userId) => `member-total-${userId}`;
const isMemberSummary = (session) => session?.recordType === "member-summary" || session?.id === memberSessionId(session?.userId);
function canonicalizeProfiles(profiles = state.users) {
  const groups = new Map(); const invalid = [];
  profiles.forEach((profile) => {
    if (profile?.id && (state.deletedUserIds.has(profile.id) || state.pendingUserDeletes.has(profile.id))) return;
    const name = displayProfileName(profile);
    const nameKey = normalizedProfileName(profile);
    if (!profile?.id || !name || !nameKey || !DEPARTMENTS.includes(profile.department)) { if (profile?.id) invalid.push(profile.id); return; }
    if (!groups.has(nameKey)) groups.set(nameKey, []);
    groups.get(nameKey).push({ ...profile, name, nameKey });
  });
  const canonical = [];
  const score = (user) => state.sessions.filter((session) => session.userId === user.id && !isZeroDurationSession(session)).reduce((sum, session) => sum + durationMs(session), 0);
  for (const [nameKey, group] of groups) {
    group.sort((a, b) => score(b) - score(a) || Number(b.id === state.currentUserId) - Number(a.id === state.currentUserId) || Number(Boolean(b.pinHash)) - Number(Boolean(a.pinHash)) || (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));
    const winner = { ...group[0], nameKey };
    canonical.push(winner);
    for (const duplicate of group.slice(1)) {
      state.userIdAliases[duplicate.id] = winner.id;
      state.deletedUserIds.add(duplicate.id); state.pendingUserDeletes.add(duplicate.id);
      state.sessions = state.sessions.map((session) => session.userId === duplicate.id ? { ...session, userId: winner.id } : session);
      if (state.currentUserId === duplicate.id) state.currentUserId = winner.id;
      if (state.deviceOwnerId === duplicate.id) state.deviceOwnerId = winner.id;
    }
  }
  Object.keys(state.userIdAliases).forEach((id) => { state.userIdAliases[id] = canonicalUserId(id); });
  invalid.forEach((id) => { state.deletedUserIds.add(id); state.pendingUserDeletes.add(id); });
  state.users = canonical;
  state.sessions = state.sessions.map((session) => canonicalUserId(session.userId) !== session.userId ? { ...session, userId: canonicalUserId(session.userId) } : session);
  if (state.currentUserId) state.currentUserId = canonicalUserId(state.currentUserId);
  if (state.deviceOwnerId) state.deviceOwnerId = canonicalUserId(state.deviceOwnerId);
  return state.users;
}
function sessionFingerprint(session) {
  const start = sessionStartMs(session); const end = session.endedAt ? asDate(session.endedAt).getTime() : "active";
  const summary = isMemberSummary(session);
  return `${session.userId}|${summary ? "summary" : "visit"}|${start}|${end}|${summary ? Number(session.totalMs) || 0 : ""}|${summary ? JSON.stringify(session.dailyTotals || {}) : ""}`;
}
function deduplicateSessions(sessions) {
  const seen = new Set(); const result = [];
  for (const session of sessions) {
    const key = sessionFingerprint(session);
    if (seen.has(key)) { state.deletedSessionIds.add(session.id); state.pendingSessionDeletes.add(session.id); continue; }
    seen.add(key); result.push(session);
  }
  return result;
}
const sessionStartMs = (session) => { const date = asDate(session?.startedAt); return date instanceof Date ? date.getTime() : NaN; };
const activeSessionsFor = (userId) => userId && (!state.firebaseReady || state.sessionResetReady) ? state.sessions.filter((item) => item.userId === userId && !item.endedAt && Number.isFinite(sessionStartMs(item))).sort((a, b) => Number(isMemberSummary(b)) - Number(isMemberSummary(a)) || sessionStartMs(a) - sessionStartMs(b)) : [];
const activeSessionFor = (userId) => activeSessionsFor(userId)[0] || null;
const activeSession = () => {
  const session = activeSessionFor(state.currentUserId);
  state.activeSessionId = session?.id || null;
  return session;
};
const asDate = (value) => { try { return value instanceof Date ? value : value?.toDate ? value.toDate() : new Date(value); } catch { return new Date(NaN); } };
const formatTime = (value) => { const date = asDate(value); return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("tr-TR", { hour: "2-digit", minute: "2-digit" }).format(date) : "--:--"; };
const durationMs = (session, now = Date.now()) => { const start = sessionStartMs(session); if (isMemberSummary(session)) { const saved = Math.max(0, Number(session.totalMs) || 0); return session?.endedAt || !Number.isFinite(start) ? saved : saved + Math.max(0, now - start); } const end = session?.endedAt ? asDate(session.endedAt).getTime() : now; return Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : 0; };
const totalMs = (userId, now = Date.now()) => state.firebaseReady && !state.sessionResetReady ? 0 : state.sessions.filter((session) => session.userId === userId).reduce((sum, session) => sum + durationMs(session, now), 0);
const localDateKey = (value) => { const date = value instanceof Date ? value : asDate(value); if (!Number.isFinite(date.getTime())) return ""; return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };
const todayTotalMs = (userId, now = Date.now()) => { if (state.firebaseReady && !state.sessionResetReady) return 0; const today = new Date(now); today.setHours(0, 0, 0, 0); const todayStart = today.getTime(); const todayEnd = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime(); const todayKey = localDateKey(today); return state.sessions.filter((session) => session.userId === userId).reduce((sum, session) => { const start = sessionStartMs(session); const end = session.endedAt ? asDate(session.endedAt).getTime() : now; const overlapToday = Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, Math.min(end, todayEnd) - Math.max(start, todayStart)) : 0; if (isMemberSummary(session)) return sum + Math.max(0, Number(session.dailyTotals?.[todayKey]) || 0) + (!session.endedAt ? overlapToday : 0); return sum + overlapToday; }, 0); };
const prettyDuration = (ms) => { const minutes = ms > 0 ? Math.max(1, Math.ceil(ms / 60000)) : 0; return `${Math.floor(minutes / 1440)} gün ${Math.floor(minutes / 60) % 24} saat ${minutes % 60} dakika`; };
const clockDuration = (ms) => { const seconds = Number.isFinite(ms) ? Math.floor(ms / 1000) : 0; return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((part) => String(part).padStart(2, "0")).join(":"); };

function readLocal() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    state.users = Array.isArray(saved.users) ? saved.users : [];
    state.users.forEach((user) => { delete user.email; delete user.emailKey; });
    state.sessions = Array.isArray(saved.sessions) ? saved.sessions : [];
    state.rememberMe = saved.rememberMe !== false;
    state.currentUserId = state.rememberMe ? (saved.currentUserId || null) : null;
    state.knownRemoteUserIds = new Set(saved.knownRemoteUserIds || []);
    state.knownRemoteSessionIds = new Set(saved.knownRemoteSessionIds || []);
    state.deletedUserIds = new Set(saved.deletedUserIds || []);
    state.deletedSessionIds = new Set(saved.deletedSessionIds || []);
    // Drop stale automatic-cleanup queues. Only explicit manager actions enqueue deletions.
    state.pendingUserDeletes = new Set((saved.pendingUserDeletes || []).filter((id) => state.deletedUserIds.has(id)));
    state.pendingSessionDeletes = new Set((saved.pendingSessionDeletes || []).filter((id) => state.deletedSessionIds.has(id)));
    state.pendingUserWrites = new Set(saved.pendingUserWrites || []);
    state.userIdAliases = saved.userIdAliases || {};
    RETIRED_USER_IDS.forEach((id) => { state.deletedUserIds.add(id); state.pendingUserDeletes.add(id); });
    PRESERVED_PROFILE_IDS.forEach((id) => { state.deletedUserIds.delete(id); state.pendingUserDeletes.delete(id); });
    state.activeSessionId = saved.activeSessionId || null;
    state.location = saved.location || null;
    state.sessionResetVersion = saved.sessionResetVersion || null;
    state.deviceId = localStorage.getItem(DEVICE_ID_KEY);
    if (!state.deviceId) {
      state.deviceId = crypto.randomUUID ? crypto.randomUUID() : `d-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(DEVICE_ID_KEY, state.deviceId);
    }
    state.deviceOwnerId = saved.deviceOwnerId || saved.currentUserId || state.users.find((user) => user.deviceId === state.deviceId)?.id || state.users[0]?.id || null;
    const owner = state.users.find((user) => user.id === state.deviceOwnerId);
    if (owner && !owner.deviceId) owner.deviceId = state.deviceId;
    canonicalizeProfiles();
    state.sessions = deduplicateSessions(state.sessions);
    saveLocal();
  } catch {
    state.users = []; state.sessions = []; state.currentUserId = null; state.activeSessionId = null;
  }
}
function saveLocal() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ users: state.users, sessions: state.sessions, currentUserId: state.rememberMe ? state.currentUserId : null, rememberMe: state.rememberMe, deviceOwnerId: state.deviceOwnerId, activeSessionId: state.activeSessionId, location: state.location, sessionResetVersion: state.sessionResetVersion, knownRemoteUserIds: [...state.knownRemoteUserIds], knownRemoteSessionIds: [...state.knownRemoteSessionIds], deletedUserIds: [...state.deletedUserIds], deletedSessionIds: [...state.deletedSessionIds], pendingUserDeletes: [...state.pendingUserDeletes], pendingSessionDeletes: [...state.pendingSessionDeletes], pendingUserWrites: [...state.pendingUserWrites], userIdAliases: state.userIdAliases })); }
  catch (error) { console.warn("Yerel kayıt yapılamadı; Firestore bağlantısı kullanılacak.", error); }
}
function mergeRemoteUsers(remoteUsers) {
  const remoteIds = new Set(remoteUsers.map((user) => user.id));
  state.knownRemoteUserIds.forEach((id) => {
    if (remoteIds.has(id)) return;
    const local = state.users.find((user) => user.id === id);
    if (!local) return;
    if ((id === state.currentUserId || id === state.deviceOwnerId) && !isNamedTestProfile(local) && DEPARTMENTS.includes(local.department) && normalizedProfileName(local)) state.pendingUserWrites.add(id);
    else state.deletedUserIds.add(id);
  });
  remoteIds.forEach((id) => state.knownRemoteUserIds.add(id));
  const localProfiles = [...state.users];
  const remoteNameKeys = new Set(remoteUsers.map(normalizedProfileName).filter(Boolean));
  const localCandidates = state.users.filter((user) => state.pendingUserWrites.has(user.id) && !remoteIds.has(user.id) && !remoteNameKeys.has(normalizedProfileName(user)) && !state.deletedUserIds.has(user.id));
  const oldSessionOwners = new Map(state.sessions.map((session) => [session.id, session.userId]));
  canonicalizeProfiles(remoteUsers);
  state.users = state.users.map((remote) => {
    const key = normalizedProfileName(remote);
    const localMatches = localProfiles.filter((user) => normalizedProfileName(user) === key).sort((a, b) => Number(b.id === state.currentUserId) - Number(a.id === state.currentUserId) || Number(Boolean(b.pinHash)) - Number(Boolean(a.pinHash)));
    const local = localMatches[0];
    if (local && local.id !== remote.id) {
      state.userIdAliases[local.id] = remote.id;
      state.deletedUserIds.add(local.id); state.pendingUserDeletes.add(local.id); state.pendingUserWrites.delete(local.id);
      if (state.currentUserId === local.id) state.currentUserId = remote.id;
      if (state.deviceOwnerId === local.id) state.deviceOwnerId = remote.id;
      state.sessions = state.sessions.map((session) => session.userId === local.id ? { ...session, userId: remote.id } : session);
    }
    return { ...local, ...remote, pinHash: remote.pinHash || local?.pinHash || "", deviceId: remote.deviceId || local?.deviceId || "" };
  });
  state.sessions.filter((session) => oldSessionOwners.has(session.id) && oldSessionOwners.get(session.id) !== session.userId).forEach((session) => saveSession(session));
  const remoteCanonicalIds = new Set(state.users.map((user) => user.id));
  const cleanedRemote = state.users.filter((user) => !state.deletedUserIds.has(user.id) && !state.pendingUserDeletes.has(user.id)).map((user) => { const cleaned = { ...user }; delete cleaned.email; delete cleaned.emailKey; return cleaned; });
  const localOnly = localCandidates.filter((user) => !remoteCanonicalIds.has(user.id) && !state.pendingUserDeletes.has(user.id));
  state.users = [...cleanedRemote, ...localOnly];
  canonicalizeProfiles();
  saveLocal();
  localOnly.filter((user) => state.pendingUserWrites.has(user.id) && !state.pendingUserDeletes.has(user.id)).forEach((user) => saveUser(user));
  remoteUsers.filter((user) => user.email || user.emailKey).filter((user) => !state.deletedUserIds.has(user.id)).forEach((user) => saveUser(user));
}
function mergeRemoteSessions(remoteSessions) {
  const localById = new Map(state.sessions.map((session) => [session.id, session]));
  const remoteIds = new Set(remoteSessions.map((session) => session.id));
  const aliasMigratedIds = new Set(remoteSessions.filter((session) => canonicalUserId(session.userId) !== session.userId).map((session) => session.id));
  state.knownRemoteSessionIds.forEach((id) => { if (!remoteIds.has(id) && state.sessions.some((session) => session.id === id)) state.deletedSessionIds.add(id); });
  remoteIds.forEach((id) => state.knownRemoteSessionIds.add(id));
  const seenFingerprints = new Set();
  const visibleRemote = remoteSessions.map((session) => canonicalUserId(session.userId) !== session.userId ? { ...session, userId: canonicalUserId(session.userId) } : session).filter((session) => {
    const start = sessionStartMs(session); const end = session.endedAt ? asDate(session.endedAt).getTime() : "active";
    const fingerprint = `${session.userId}|${session.recordType || "legacy"}|${start}|${end}|${Number(session.totalMs) || 0}`;
    if (seenFingerprints.has(fingerprint)) { state.deletedSessionIds.add(session.id); state.pendingSessionDeletes.add(session.id); return false; }
    seenFingerprints.add(fingerprint);
    return !state.deletedSessionIds.has(session.id) && !state.pendingSessionDeletes.has(session.id);
  });
  const sessionsToSync = [];
  const merged = visibleRemote.map((remote) => {
    const local = localById.get(remote.id);
    if (!local) { if (aliasMigratedIds.has(remote.id)) sessionsToSync.push(remote); return remote; }
    if (aliasMigratedIds.has(remote.id) || (local.userId !== remote.userId && state.userIdAliases[local.userId] === remote.userId)) sessionsToSync.push({ ...local, ...remote });
    const localEnd = local.endedAt ? asDate(local.endedAt).getTime() : 0;
    const remoteEnd = remote.endedAt ? asDate(remote.endedAt).getTime() : 0;
    const localStart = sessionStartMs(local); const remoteStart = sessionStartMs(remote);
    if (isMemberSummary(local) && (Number(local.totalMs || 0) > Number(remote.totalMs || 0) || localStart > remoteStart || localEnd > remoteEnd)) { sessionsToSync.push(local); return { ...remote, ...local }; }
    if (localEnd > remoteEnd) { sessionsToSync.push(local); return { ...remote, endedAt: local.endedAt }; }
    return { ...local, ...remote };
  });
  const localOnly = state.sessions.filter((session) => (!remoteIds.has(session.id) || state.pendingSessionDeletes.has(session.id)) && !state.deletedSessionIds.has(session.id) && state.users.some((user) => user.id === canonicalUserId(session.userId)));
  sessionsToSync.push(...localOnly);
  state.sessions = deduplicateSessions([...merged, ...localOnly]).sort((a, b) => asDate(b.startedAt) - asDate(a.startedAt));
  saveLocal();
  sessionsToSync.filter((session) => !isZeroDurationSession(session) && !state.pendingSessionDeletes.has(session.id)).forEach((session) => saveSession(session));
}
function enqueueWrite(operation) {
  state.writeQueue = state.writeQueue.then(operation).catch((error) => { console.warn("Firestore eşitlemesi ertelendi; yerel kayıt korunuyor.", error); setSync("offline", "Cihazda kayıtlı"); return false; });
  return state.writeQueue;
}
function setSync(kind, text) { const el = $("syncStatus"); el.className = `cloud-status ${kind || ""}`; el.lastElementChild.textContent = text; }
function toast(message, error = false) { const el = $("toast"); el.textContent = message; el.className = `toast show${error ? " error" : ""}`; clearTimeout(state.toastHandle); state.toastHandle = setTimeout(() => { el.className = "toast"; }, 2800); }

async function resetLegacySessionsOnce() {
  if (!state.firebaseReady || !state.db) return false;
  if (state.sessionResetReady) return true;
  if (state.sessionResetPromise) return state.sessionResetPromise;
  // Keep existing Firestore and local history intact. This readiness gate must never
  // perform the old global session deletion or reset member totals.
  state.sessionResetPromise = Promise.resolve().then(() => {
    state.sessionResetVersion = SESSION_RESET_VERSION;
    state.sessionResetReady = true;
    saveLocal();
    render();
    void processPendingWorkshopQr();
    return true;
  }).finally(() => { state.sessionResetPromise = null; });
  return state.sessionResetPromise;

  /* Legacy destructive migration retained below for reference only; unreachable. */
  let markerRef = null;
  let ownsReset = false;
  state.sessionResetPromise = (async () => {
    const { collection, deleteDoc, doc, getDocsFromServer, runTransaction, serverTimestamp, setDoc } = state.firestore;
    markerRef = doc(state.db, "teams", TEAM_ID, "settings", "session-reset-v2");
    const claim = await runTransaction(state.db, async (transaction) => {
      const snapshot = await transaction.get(markerRef);
      const marker = snapshot.exists() ? snapshot.data() : null;
      if (marker?.status === "complete" && marker.version === SESSION_RESET_VERSION) return { status: "complete", resetAt: Number(marker.resetAt) || Date.now() };
      if (marker?.status === "running" && Date.now() - (Number(marker.startedAtMs) || 0) < 120000) return { status: "waiting" };
      transaction.set(markerRef, { version: SESSION_RESET_VERSION, status: "running", owner: state.deviceId || "browser", startedAtMs: Date.now() }, { merge: true });
      return { status: "claimed" };
    });

    if (claim.status === "waiting") {
      window.setTimeout(() => { if (state.firebaseReady && !state.sessionResetReady) void resetLegacySessionsOnce(); }, 1500);
      return false;
    }
    if (claim.status === "claimed") {
      ownsReset = true;
      const usersRef = collection(state.db, "teams", TEAM_ID, "users");
      const sessionsRef = collection(state.db, "teams", TEAM_ID, "sessions");
      const [usersSnapshot, sessionsSnapshot] = await Promise.all([getDocsFromServer(usersRef), getDocsFromServer(sessionsRef)]);
      for (let index = 0; index < sessionsSnapshot.docs.length; index += 100) {
        await Promise.all(sessionsSnapshot.docs.slice(index, index + 100).map((session) => deleteDoc(doc(sessionsRef, session.id))));
      }
      // Keep every profile, including Esma and Ömer; only reset stored totals.
      for (let index = 0; index < usersSnapshot.docs.length; index += 100) {
        await Promise.all(usersSnapshot.docs.slice(index, index + 100).map((profile) => setDoc(doc(usersRef, profile.id), { totalMs: 0, dailyTotals: {} }, { merge: true })));
      }
      const resetAt = Date.now();
      await runTransaction(state.db, async (transaction) => {
        const snapshot = await transaction.get(markerRef);
        const marker = snapshot.exists() ? snapshot.data() : null;
        if (marker?.owner === (state.deviceId || "browser")) transaction.set(markerRef, { version: SESSION_RESET_VERSION, status: "complete", resetAt, completedAt: serverTimestamp() }, { merge: true });
      });
    }

    if (state.sessionResetVersion !== SESSION_RESET_VERSION) {
      state.sessions = [];
      state.activeSessionId = null;
      state.knownRemoteSessionIds.clear();
      state.deletedSessionIds.clear();
      state.pendingSessionDeletes.clear();
      state.sessionResetVersion = SESSION_RESET_VERSION;
      saveLocal();
    }
    state.sessionResetReady = true;
    render();
    void processPendingWorkshopQr();
    return true;
  })().catch((error) => {
    if (ownsReset && markerRef) {
      try { await state.firestore.setDoc(markerRef, { status: "failed", lastError: String(error?.message || error), failedAt: state.firestore.serverTimestamp() }, { merge: true }); } catch { /* Preserve the original failure for the console. */ }
    }
    console.error("Eski oturumlar sıfırlanamadı:", error);
    state.sessionResetReady = false;
    toast("Eski hatalı oturumlar temizlenemedi; giriş-çıkış akışı devam ediyor. Bağlantıyı kontrol et.", true);
    window.setTimeout(() => {
      if (state.firebaseReady && !state.sessionResetReady) void resetLegacySessionsOnce();
    }, 5000);
    return false;
  }).finally(() => { state.sessionResetPromise = null; });
  return state.sessionResetPromise;
}

async function cleanupPreviousBrokenSessions() {
  const { collection, deleteDoc, doc, getDocsFromServer, setDoc } = state.firestore;
  const usersRef = collection(state.db, "teams", TEAM_ID, "users");
  const sessionsRef = collection(state.db, "teams", TEAM_ID, "sessions");
  const [usersSnapshot, sessionsSnapshot] = await Promise.all([getDocsFromServer(usersRef), getDocsFromServer(sessionsRef)]);
  const userIds = new Set(usersSnapshot.docs.map((profile) => profile.id));
  const deleteIds = new Set();
  const repairs = [];
  const now = Date.now();
  const invalidRecord = (session) => {
    if (!session?.userId || !userIds.has(session.userId)) return true;
    const startMs = sessionStartMs(session);
    const endMs = session.endedAt ? asDate(session.endedAt).getTime() : NaN;
    const summary = isMemberSummary(session);
    const hasSavedTime = Math.max(0, Number(session.totalMs) || 0) > 0 || Object.values(session.dailyTotals || {}).some((value) => Number(value) > 0);
    if (summary && !Number.isFinite(startMs)) return !hasSavedTime;
    if (!summary) return !Number.isFinite(startMs) || !Number.isFinite(endMs) && Boolean(session.endedAt) || !session.endedAt || endMs <= startMs;
    return Boolean(session.endedAt) && endMs <= startMs && !hasSavedTime;
  };

  for (const item of sessionsSnapshot.docs) {
    const session = { id: item.id, ...item.data() };
    if (invalidRecord(session)) deleteIds.add(item.id);
    else if (isMemberSummary(session) && !Number.isFinite(sessionStartMs(session))) {
      repairs.push(setDoc(doc(sessionsRef, item.id), { startedAt: new Date(now), endedAt: new Date(now) }, { merge: true }));
    }
  }
  await Promise.all(repairs);
  const deleteList = [...deleteIds];
  for (let index = 0; index < deleteList.length; index += 100) {
    await Promise.all(deleteList.slice(index, index + 100).map((id) => deleteDoc(doc(sessionsRef, id))));
  }
  state.sessions = state.sessions.filter((session) => !invalidRecord(session) && !deleteIds.has(session.id));
  for (const id of deleteIds) {
    state.knownRemoteSessionIds.delete(id);
    state.deletedSessionIds.delete(id);
    state.pendingSessionDeletes.delete(id);
    if (state.activeSessionId === id) state.activeSessionId = null;
  }
  saveLocal();
}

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
    void resetLegacySessionsOnce().catch((error) => console.error("Oturum hazırlığı tamamlanamadı:", error));
    const { collection, query, onSnapshot, orderBy } = dbSdk;
    onSnapshot(query(collection(state.db, "teams", TEAM_ID, "users"), orderBy("name")), (snapshot) => {
      try {
        mergeRemoteUsers(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
        state.usersSnapshotReady = true; refreshAfterRemoteSnapshot();
      } catch (error) { console.error("Kullanıcı listesi ekrana aktarılamadı:", error); }
    }, (error) => { console.error(error); setSync("error", "Firestore erişim hatası"); });
    let sessionsListenerAttached = false;
    const attachSessionsListener = () => {
      if (sessionsListenerAttached || !state.sessionResetReady) return false;
      sessionsListenerAttached = true;
      onSnapshot(query(collection(state.db, "teams", TEAM_ID, "sessions"), orderBy("startedAt", "desc")), (snapshot) => {
        try {
          mergeRemoteSessions(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
          state.sessionsSnapshotReady = true; refreshAfterRemoteSnapshot();
        } catch (error) { console.error("Unable to render session snapshot:", error); }
      }, (error) => { console.error("Firestore sessions unavailable:", error); setSync("error", "Firestore erişim hatası"); });
      return true;
    };
    void resetLegacySessionsOnce().then((ready) => {
      if (ready && attachSessionsListener()) return;
      const retryAttach = () => {
        if (!state.firebaseReady || sessionsListenerAttached) return;
        if (attachSessionsListener()) return;
        window.setTimeout(retryAttach, 1500);
      };
      window.setTimeout(retryAttach, 1500);
    }).catch((error) => console.error("Session reset background task failed:", error));
    const locationRef = dbSdk.doc(state.db, "teams", TEAM_ID, "settings", "location");
    dbSdk.onSnapshot(locationRef, (snapshot) => {
      try {
        if (snapshot.exists()) state.location = snapshot.data();
        else if (state.location) saveLocation(state.location, false);
        state.locationReady = true;
        saveLocal(); render();
        void processPendingWorkshopQr().catch((error) => console.error("QR işlemi başlatılamadı:", error));
        void checkActiveLocation().catch((error) => console.error("Konum kontrolü başlatılamadı:", error));
      } catch (error) {
        console.error("Atölye konumu arayüze aktarılamadı:", error);
        state.locationReady = true;
        void processPendingWorkshopQr().catch((failure) => console.error("QR işlemi başlatılamadı:", failure));
      }
    }, (error) => { console.error("Konum ayarı okunamadı", error); state.locationReady = true; void processPendingWorkshopQr(); });
  } catch (error) { console.error("Firebase bağlantısı kurulamadı:", error); state.firebaseReady = false; setSync("offline", "Cihazda kayıtlı"); toast("Firestore bağlantısı kurulamadı. Oturum başlatılamadı; bağlantı gelince sayfayı yenile.", true); }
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
  if (!state.firebaseReady) { state.pendingUserWrites.add(user.id); saveLocal(); return Promise.resolve(false); }
  const { doc, setDoc } = state.firestore;
  return enqueueWrite(() => setDoc(doc(dbCollection("users"), user.id), { name: user.name, nameKey: user.nameKey, email: state.firestore.deleteField(), emailKey: state.firestore.deleteField(), deviceId: user.deviceId || "", department: user.department, pinHash: user.pinHash, createdAt: user.createdAt }, { merge: true }).then(() => true)).then((saved) => { if (saved) state.pendingUserWrites.delete(user.id); saveLocal(); return saved; });
}
function saveSession(session) {
  if (!state.firebaseReady) { saveLocal(); return Promise.resolve(); }
  const { doc, setDoc } = state.firestore;
  const data = { userId: session.userId, startedAt: asDate(session.startedAt), startTime: asDate(session.startedAt) };
  if (session.endedAt) data.endedAt = asDate(session.endedAt);
  else if (isMemberSummary(session)) data.endedAt = state.firestore.deleteField();
  if (isMemberSummary(session)) { data.recordType = "member-summary"; data.totalMs = Math.max(0, Number(session.totalMs) || 0); data.dailyTotals = session.dailyTotals || {}; }
  const writes = [setDoc(doc(dbCollection("sessions"), session.id), data, { merge: true })];
  if (isMemberSummary(session)) writes.push(setDoc(doc(dbCollection("users"), session.userId), { totalMs: Math.max(0, Number(session.totalMs) || 0), dailyTotals: session.dailyTotals || {} }, { merge: true }));
  return Promise.all(writes).then(() => { setSync("", "Firestore'a bağlı"); return true; }).catch((error) => { console.error("Oturum cihazda kayıtlı; Firestore eşitlemesi yapılamadı.", error); setSync("offline", "Cihazda kayıtlı"); saveLocal(); return false; });
}
function isZeroDurationSession(session, now = Date.now()) {
  if (isMemberSummary(session) && durationMs(session, now) > 0) return false;
  return !Number.isFinite(sessionStartMs(session)) || Boolean(session.endedAt && durationMs(session, now) <= 0);
}
function isNamedTestProfile(user) {
  const name = normalizeName(user.nameKey || user.name);
  return name.includes("sülo") || /(^|[^a-z0-9])(test|deneme)(?=$|[^a-z0-9])/.test(name);
}
function refreshAfterRemoteSnapshot() {
  reconcileCurrentUser(); render();
  void processPendingWorkshopQr();
  void checkActiveLocation();
}
async function cleanupZeroDurationRecords() {
  // Automatic profile/session deletion is disabled; only the confirmed manager action deletes records.
  return false;
  /*
  if (!state.firebaseReady || state.cleanupPromise) return state.cleanupPromise || false;
  const now = Date.now();
  const knownUserIds = new Set(state.users.map((user) => user.id));
  const zeroSessions = state.sessions.filter((session) => isZeroDurationSession(session, now) || (state.usersSnapshotReady && !knownUserIds.has(session.userId)));
  const zeroUsers = state.users.filter((user) => {
    const records = state.sessions.filter((session) => session.userId === user.id);
    return isNamedTestProfile(user) || (records.length > 0 && records.every((session) => isZeroDurationSession(session, now)));
  });
  const userIds = new Set([...zeroUsers.map((user) => user.id), ...state.pendingUserDeletes]);
  const sessionIds = new Set([...zeroSessions.map((session) => session.id), ...state.pendingSessionDeletes]);
  state.sessions.filter((session) => userIds.has(session.userId)).forEach((session) => sessionIds.add(session.id));
  if (!sessionIds.size && !userIds.size) return false;
  sessionIds.forEach((id) => state.pendingSessionDeletes.add(id)); userIds.forEach((id) => state.pendingUserDeletes.add(id)); saveLocal();
  state.cleanupPromise = (async () => {
    const { deleteDoc, doc } = state.firestore;
    try {
      await state.writeQueue;
      await Promise.all([
        ...[...sessionIds].map((id) => deleteDoc(doc(dbCollection("sessions"), id))),
        ...[...userIds].map((id) => deleteDoc(doc(dbCollection("users"), id)))
      ]);
      sessionIds.forEach((id) => { state.pendingSessionDeletes.delete(id); state.deletedSessionIds.add(id); });
      userIds.forEach((id) => { state.pendingUserDeletes.delete(id); state.deletedUserIds.add(id); });
      state.sessions = state.sessions.filter((session) => !sessionIds.has(session.id));
      state.users = state.users.filter((user) => !userIds.has(user.id));
      if (userIds.has(state.deviceOwnerId)) state.deviceOwnerId = null;
      const removedCurrentUser = userIds.has(state.currentUserId);
      if (removedCurrentUser) { state.currentUserId = null; state.activeSessionId = null; }
      saveLocal();
      setSync("", "Firestore'a bağlı");
      if (removedCurrentUser) openAuth(state.users.length ? "login" : "register");
      if (userIds.size || sessionIds.size) toast(`${userIds.size} test/boş profil ve ${sessionIds.size} oturum Firestore'dan silindi.`);
      return true;
    } catch (error) {
      console.warn("0 süreli kayıtlar Firestore'dan silinemedi; tekrar denenecek.", error);
      setSync("error", "Boş kayıt temizliği bekliyor");
      return false;
    } finally { state.cleanupPromise = null; }
  })();
  return state.cleanupPromise;
  */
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
  $("authDescription").textContent = isRegister ? "Atölye takibini başlatmak için bilgilerini gir." : "Hesabına devam etmek için adını ve 4 haneli PIN'ini gir.";
  $("nameLabel").hidden = false; $("fullName").hidden = false; $("nameLabel").textContent = isRegister ? "Ad Soyad" : "Kayıtlı Ad Soyad"; $("fullName").placeholder = isRegister ? "Örn. Deniz Yılmaz" : "Kayıtta kullandığın ad soyad"; $("departmentLabel").hidden = !isRegister; $("department").hidden = !isRegister;
  $("pinHint").textContent = isRegister ? "PIN'in bu cihazda hatırlanır." : "Kayıtlı adını ve 4 haneli PIN'ini kullan.";
  $("authSubmit").innerHTML = isRegister ? 'Hesap oluştur <span>→</span>' : 'Giriş yap <span>→</span>';
  $("rememberRow").hidden = isRegister; $("rememberMe").checked = isRegister ? true : state.rememberMe; $("pinRecoveryButton").hidden = isRegister; $("pinRecoveryBox").hidden = true; $("pinRecoveryMessage").hidden = true; $("pinRecoveryMessage").textContent = "";
  document.querySelectorAll(".auth-tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.mode === mode)); $("formError").textContent = "";
}
function openAuth(mode = "register", canClose = false) { switchMode(mode); $("modalClose").hidden = !canClose; $("authModal").hidden = false; setTimeout(() => $(mode === "register" ? "fullName" : "pin").focus(), 50); }
function closeAuth() { if (currentUser()) $("authModal").hidden = true; }
async function findRemoteDuplicate(field, value) {
  if (!state.firebaseReady || !value) return null;
  const { collection, query, where, getDocs } = state.firestore;
  const result = await getDocs(query(collection(state.db, "teams", TEAM_ID, "users"), where(field, "==", value)));
  const item = result.docs[0]; return item ? { id: item.id, ...item.data() } : null;
}
async function findRemoteUsersByName(nameKey) {
  if (!state.firebaseReady || !nameKey) return [];
  const { collection, getDocs } = state.firestore;
  const result = await getDocs(collection(state.db, "teams", TEAM_ID, "users"));
  const matches = result.docs.map((item) => ({ id: item.id, ...item.data() })).filter((user) => normalizedProfileName(user) === nameKey);
  matches.sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));
  return matches;
}
async function findRemoteUserByName(nameKey) { return (await findRemoteUsersByName(nameKey))[0] || null; }
function profileData(user) { return { name: user.name, nameKey: normalizeName(user.nameKey || user.name), deviceId: user.deviceId || "", department: user.department, pinHash: user.pinHash || "", createdAt: user.createdAt || new Date().toISOString() }; }
async function createUserIfAbsent(user) {
  if (!state.firebaseReady) throw new Error("FIRESTORE_UNAVAILABLE");
  const { doc, runTransaction } = state.firestore;
  const reference = doc(dbCollection("users"), user.id);
  const result = await runTransaction(state.db, async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (snapshot.exists()) return { created: false, user: { id: snapshot.id, ...snapshot.data() } };
    transaction.set(reference, profileData(user));
    return { created: true, user };
  });
  if (result.created) state.knownRemoteUserIds.add(user.id);
  return result;
}
function useExistingUser(user) {
  const index = state.users.findIndex((item) => item.id === user.id);
  if (index < 0) state.users.push(user); else state.users[index] = user;
  state.currentUserId = user.id; state.rememberMe = true; $("rememberMe").checked = true; state.deviceOwnerId = state.deviceOwnerId || user.id; state.activeSessionId = activeSessionFor(user.id)?.id || null; saveLocal();
  toast(`Tekrar hoş geldin, ${user.name.split(" ")[0]}!`); $("authModal").hidden = true; $("authForm").reset(); render();
}
async function resetPin() {
  const name = cleanDisplayName($("resetName").value); const nameKey = normalizeName(name); const department = $("resetDepartment").value; const newPin = $("resetPin").value.trim();
  $("pinRecoveryMessage").hidden = false;
  if (name.length < 3 || !DEPARTMENTS.includes(department) || !/^\d{4}$/.test(newPin)) { $("pinRecoveryMessage").textContent = "Adını, kayıtlı birimini ve yeni 4 haneli PIN'ini doğru gir."; return; }
  try {
    let user = state.users.find((item) => normalizedProfileName(item) === nameKey && item.department === department);
    if (!user && state.firebaseReady) { const remoteUser = await findRemoteUserByName(nameKey); if (remoteUser?.department === department) user = remoteUser; }
    if (!user) { $("pinRecoveryMessage").textContent = !state.firebaseReady ? "Bu cihazda bu profil bulunamadı. Başka cihazdaki hesabı bulmak ve PIN'i eşitlemek için internet bağlantısını aç." : "Bu ad ve birimle eşleşen kayıt bulunamadı. Bilgilerini kontrol et veya takım yöneticine ulaş."; return; }
    user.pinHash = await hashPin(newPin);
    const index = state.users.findIndex((item) => item.id === user.id); if (index < 0) state.users.push(user); else state.users[index] = user;
    if (!state.deviceOwnerId) state.deviceOwnerId = user.id;
    saveLocal(); const savedToCloud = await saveUser(user);
    $("pinRecoveryMessage").textContent = savedToCloud === false ? "PIN bu cihazda güncellendi. Farklı cihazlarda da kullanabilmek için internet bağlantısı gerekir; bağlantı geldiğinde tekrar dene." : "PIN güncellendi. Giriş ekranında kayıtlı adın ve yeni PIN'inle devam edebilirsin.";
    $("resetPin").value = ""; $("fullName").value = user.name;
  } catch (error) { console.warn("PIN güncellenemedi.", error); $("pinRecoveryMessage").textContent = "PIN güncellenemedi. Bağlantını kontrol et ve tekrar dene."; }
}
async function handleAuth(event) {
  event.preventDefault(); const pin = $("pin").value.trim(); const errorEl = $("formError"); errorEl.textContent = "";
  if (!/^\d{4}$/.test(pin)) { errorEl.textContent = "PIN 4 rakamdan oluşmalı."; return; }
  const button = $("authSubmit"); button.disabled = true;
  try {
    const pinHash = await hashPin(pin);
    if (state.authMode === "register") {
      const name = cleanDisplayName($("fullName").value); const nameKey = normalizeName(name); const department = $("department").value;
      if (name.length < 3) { errorEl.textContent = "Lütfen adını ve soyadını yaz."; return; }
      if (!DEPARTMENTS.includes(department)) { errorEl.textContent = "Lütfen geçerli bir birim seç."; return; }
      if (!state.firebaseReady) { errorEl.textContent = "Yeni hesap Firestore'a kaydedilemedi. İnternet bağlantısını kontrol edip yeniden dene."; return; }
      const duplicate = state.users.find((user) => normalizedProfileName(user) === nameKey);
      if (duplicate) {
        if (duplicate.pinHash && duplicate.pinHash === pinHash) { useExistingUser(duplicate); return; }
        errorEl.textContent = "Bu isim zaten kayıtlı. İkinci hesap açamazsın; giriş yap veya PIN'ini yenile."; switchMode("login"); $("fullName").value = duplicate.name; return;
      }
      if (state.deviceOwnerId) { errorEl.textContent = "Bu cihazda zaten bir profil kayıtlı. Yeni profil açamazsın; giriş yap sekmesinden mevcut hesabını aç."; return; }
      if (state.firebaseReady) {
        const [remoteNameMatches, remoteDeviceMatch] = await Promise.all([findRemoteUsersByName(nameKey), findRemoteDuplicate("deviceId", state.deviceId)]);
        if (remoteNameMatches.length) {
          const remoteNameMatch = remoteNameMatches.find((user) => user.pinHash === pinHash) || remoteNameMatches[0];
          if (remoteNameMatch.pinHash && remoteNameMatch.pinHash === pinHash) { useExistingUser(remoteNameMatch); return; }
          errorEl.textContent = "Bu ad zaten kayıtlı. İkinci hesap açamazsın; giriş yap veya PIN'ini yenile."; switchMode("login"); $("fullName").value = remoteNameMatch.name; return;
        }
        if (remoteDeviceMatch) { errorEl.textContent = "Bu cihazda zaten bir profil kayıtlı. Yeni profil açamazsın; mevcut hesabınla giriş yap."; return; }
      }
      const user = { id: stableUserDocumentId(nameKey), name, nameKey, deviceId: state.deviceId, department, pinHash, createdAt: new Date().toISOString() };
      const creation = await createUserIfAbsent(user);
      if (!creation.created) {
        const existing = creation.user;
        if (existing.pinHash && existing.pinHash === pinHash) { useExistingUser(existing); return; }
        errorEl.textContent = "Bu ad için hesap zaten oluşturuldu. Yeni belge açılmadı; Giriş yap veya PIN'imi Unuttum seçeneğini kullan."; switchMode("login"); $("fullName").value = existing.name || name; return;
      }
      state.users.push(user); state.currentUserId = user.id; state.rememberMe = true; $("rememberMe").checked = true; state.deviceOwnerId = user.id; state.activeSessionId = null; saveLocal(); toast(`Hoş geldin, ${name.split(" ")[0]}!`);
    } else {
      const loginKey = normalizeName($("fullName").value);
      let account = state.users.find((item) => normalizedProfileName(item) === loginKey) || null;
      if (state.firebaseReady && (!account || account.pinHash !== pinHash)) {
        const remoteAccounts = await findRemoteUsersByName(loginKey);
        const matchingPin = remoteAccounts.find((item) => item.pinHash && item.pinHash === pinHash);
        if (matchingPin) account = matchingPin;
        else if (!account) account = remoteAccounts[0] || null;
      }
      if (!account) { errorEl.textContent = !state.firebaseReady ? "Bu cihazda bu adla kayıt bulunamadı. İnternet bağlantısını açıp tekrar dene." : "Bu adla kayıt bulunamadı. Adını kontrol et veya Yeni kayıt sekmesini kullan."; return; }
      if (!account.pinHash) { errorEl.textContent = "Bu hesabın PIN'i henüz ayarlanmamış. PIN'imi Unuttum seçeneğiyle yeni PIN belirle."; return; }
      if (account.pinHash !== pinHash) { errorEl.textContent = "PIN hatalı. PIN'ini kontrol et veya PIN'imi Unuttum seçeneğini kullan."; return; }
      const user = account;
      if (!state.users.some((item) => item.id === user.id)) state.users.push(user);
      state.rememberMe = $("rememberMe").checked; state.currentUserId = user.id; if (!state.deviceOwnerId) state.deviceOwnerId = user.id; const session = activeSessionFor(user.id); state.activeSessionId = session?.id || null; saveLocal(); toast(`Tekrar hoş geldin, ${user.name.split(" ")[0]}!`);
    }
    $("authModal").hidden = true; $("authForm").reset(); render(); void processPendingWorkshopQr();
  } catch (error) {
    console.error(error);
    errorEl.textContent = state.authMode === "register"
      ? "Kayıt Firestore'a yazılamadı. İnternet bağlantısını kontrol et; hesap oluşturulmadı, yeniden deneyebilirsin."
      : "Giriş doğrulanamadı. Bağlantını kontrol edip yeniden dene.";
  }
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
function getDevicePosition() {
  if (!navigator.geolocation) return Promise.reject(new Error("Bu cihaz konum bilgisini desteklemiyor."));
  return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, (error) => reject(new Error(error.code === error.PERMISSION_DENIED ? "Konum izni verilmedi. Tarayıcı ayarlarından konum iznini aç." : "GPS konumu alınamadı. Konum servisini kontrol et.")), { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }));
}
function isInsideWorkshop(position) {
  if (!state.location || !Number.isFinite(Number(state.location.latitude)) || !Number.isFinite(Number(state.location.longitude))) return false;
  const distance = distanceMeters(position.coords.latitude, position.coords.longitude, Number(state.location.latitude), Number(state.location.longitude));
  const accuracy = Math.max(0, Number(position.coords.accuracy) || 0);
  return distance - accuracy <= MAX_MESAFE_METRE;
}
async function checkLocation() {
  if (!KONUM_KONTROLU_AKTIF) return true;
  if (!state.location || !Number.isFinite(Number(state.location.latitude)) || !Number.isFinite(Number(state.location.longitude))) {
    toast("Atölye merkezi ayarlı değil. Kurucu önce Atölye Konumu kartından konumu kaydetmeli.", true);
    return false;
  }
  try {
    const position = await getDevicePosition();
    const distance = distanceMeters(position.coords.latitude, position.coords.longitude, Number(state.location.latitude), Number(state.location.longitude));
    const accuracy = Math.max(0, Number(position.coords.accuracy) || 0);
    if (distance - accuracy > MAX_MESAFE_METRE) { toast(`Atölye konumunda değilsiniz (yaklaşık ${Math.round(distance)} m). QR oturumu açılmadı.`, true); return null; }
    state.lastLocationCheckAt = Date.now();
    state.outsideLocationSamples = 0;
    return position;
  } catch (error) { toast(error.message || "Konum alınamadı.", true); return false; }
}
function signOut() {
  state.currentUserId = null; state.activeSessionId = null; saveLocal(); render();
  openAuth(state.users.length ? "login" : "register"); toast("Hesaptan çıkış yapıldı.");
}
function addElapsedByLocalDay(dailyTotals, startMs, endMs) {
  let cursor = startMs;
  while (cursor < endMs) {
    const current = new Date(cursor);
    const nextDay = new Date(current);
    nextDay.setHours(24, 0, 0, 0);
    const segmentEnd = Math.min(endMs, nextDay.getTime());
    const dayKey = localDateKey(current);
    dailyTotals[dayKey] = Math.max(0, Number(dailyTotals[dayKey]) || 0) + Math.max(0, segmentEnd - cursor);
    cursor = segmentEnd;
  }
}

async function closeActiveSession(reason = "Atölye yarıçapının dışına çıktığın için oturum otomatik kapatıldı.") {
  const user = currentUser();
  if (!user || state.checkBusy) return;
  const sessionsToClose = activeSessionsFor(user.id);
  if (!sessionsToClose.length) return;
  state.checkBusy = true;
  const endedAtMs = Date.now();
  state.outsideLocationSamples = 0;
  const primarySession = activeSessionFor(user.id) || sessionsToClose[0];
  for (const session of sessionsToClose) {
    if (session.id !== primarySession.id) {
      session.endedAt = sessionStartMs(session);
      continue;
    }
    const startedAtMs = sessionStartMs(session);
    if (!Number.isFinite(startedAtMs)) { session.endedAt = endedAtMs; continue; }
    if (isMemberSummary(session)) {
      const elapsed = Math.max(0, endedAtMs - startedAtMs);
      session.totalMs = Math.max(0, Number(session.totalMs) || 0) + elapsed;
      session.dailyTotals = { ...(session.dailyTotals || {}) };
      addElapsedByLocalDay(session.dailyTotals, startedAtMs, endedAtMs);
    }
    session.endedAt = Math.max(endedAtMs, startedAtMs);
  }
  state.activeSessionId = null;
  saveLocal(); render();
  toast("Konum sınırı dışında algılandı; oturum süresi kaydediliyor.");
  try {
    const results = await Promise.all(sessionsToClose.map((session) => saveSession(session)));
    if (results.some((result) => result === false)) {
      console.error("Oturum yerelde kapatıldı ancak Firestore eşitlemesi başarısız oldu.");
      setSync("error", "Süre eşitlenemedi");
      toast("Oturum kapandı ve süre cihazda korundu; Firestore eşitlemesi başarısız, bağlantı gelince yeniden dene.", true);
    } else {
      setSync("", "Firestore'a bağlı");
      toast(reason);
    }
  } catch (error) {
    console.error("Oturum süresi Firestore'a yazılamadı:", error);
    setSync("error", "Süre eşitlenemedi");
    toast("Oturum kapandı ve süre cihazda korundu; Firestore yazımı başarısız oldu.", true);
  } finally {
    state.checkBusy = false;
    render();
  }
}

async function startSessionFromQr() {
  const user = currentUser();
  if (!user) { openAuth("login"); toast("Önce hesabına giriş yap.", true); return false; }
  if (state.checkBusy) return false;
  if (!state.firebaseReady || !state.db) { toast("Firestore bağlantısı kurulmadan oturum başlatılamadı. Bağlantı gelince sayfayı yenile.", true); return false; }
  if (!state.sessionResetReady) return false;
  if (!state.locationReady) { toast("Atölye konumu yükleniyor; birazdan yeniden dene.", true); return false; }
  if (!state.location || !Number.isFinite(Number(state.location.latitude)) || !Number.isFinite(Number(state.location.longitude))) { toast("Atölye koordinatı ayarlı değil. Kurucu atölye konumunu kaydetmeli.", true); return false; }
  state.checkBusy = true;
  try {
    const verifiedPosition = await checkLocation();
    if (!verifiedPosition) return false;
    const startedAt = Date.now();
    const sessionId = memberSessionId(user.id);
    let session = state.sessions.find((item) => item.id === sessionId);
    if (!session) {
      session = { id: sessionId, userId: user.id, recordType: "member-summary", totalMs: 0, dailyTotals: {}, startedAt, startTime: startedAt, endedAt: null };
      state.sessions.unshift(session);
    } else {
      session.startedAt = startedAt; session.startTime = startedAt; session.endedAt = null;
      session.recordType = "member-summary"; session.totalMs = Math.max(0, Number(session.totalMs) || 0); session.dailyTotals = session.dailyTotals || {};
    }
    state.activeSessionId = session.id;
    saveLocal(); render();

    const { doc, runTransaction } = state.firestore;
    const sessionRef = doc(state.db, "teams", TEAM_ID, "sessions", sessionId);
    const result = await runTransaction(state.db, async (transaction) => {
      const snapshot = await transaction.get(sessionRef);
      const remote = snapshot.exists() ? snapshot.data() : null;
      if (remote && !remote.endedAt) {
        return { alreadyActive: true, session: { ...remote, id: sessionId, userId: remote.userId || user.id, recordType: remote.recordType || "member-summary" } };
      }
      const mergedDaily = { ...(remote?.dailyTotals || {}) };
      for (const [day, value] of Object.entries(session.dailyTotals || {})) mergedDaily[day] = Math.max(Number(mergedDaily[day]) || 0, Number(value) || 0);
      const mergedTotal = Math.max(Number(remote?.totalMs) || 0, Number(session.totalMs) || 0);
      const savedSession = { ...session, totalMs: mergedTotal, dailyTotals: mergedDaily, startedAt: new Date(startedAt), startTime: new Date(startedAt), endedAt: null };
      transaction.set(sessionRef, {
        userId: user.id,
        recordType: "member-summary",
        startedAt: new Date(startedAt),
        startTime: new Date(startedAt),
        endedAt: state.firestore.deleteField(),
        totalMs: mergedTotal,
        dailyTotals: mergedDaily
      }, { merge: true });
      transaction.set(doc(state.db, "teams", TEAM_ID, "users", user.id), { totalMs: mergedTotal, dailyTotals: mergedDaily }, { merge: true });
      return { alreadyActive: false, session: savedSession };
    });

    session = result.session;
    const existingIndex = state.sessions.findIndex((item) => item.id === sessionId);
    if (existingIndex >= 0) state.sessions[existingIndex] = session;
    else state.sessions.unshift(session);
    state.activeSessionId = sessionId;
    state.knownRemoteSessionIds.add(sessionId);
    saveLocal(); render(); setSync("", "Firestore'a bağlı");
    toast(result.alreadyActive ? "Açık atölye oturumun bulundu; sayaç mevcut başlangıç zamanından sürüyor." : "Konum doğrulandı; atölye oturumun ve süren başladı.");
    return true;
  } catch (error) {
    console.error("QR oturumu açılamadı:", error);
    setSync("error", "Oturum eşitlenemedi");
    toast(`Konum doğrulandı ancak oturum Firestore'a yazılamadı: ${error?.message || "bağlantı hatası"}. Yerel sayaç korunuyor.`, true);
    return false;
  } finally {
    state.checkBusy = false;
    render();
  }
}

async function processPendingWorkshopQr() {
  if (!state.qrEntryPending || !currentUser() || !state.firebaseReady || !state.sessionResetReady || !state.locationReady) return;
  if (state.checkBusy || state.locationCheckBusy) return;
  if (!state.qrEntryPending) return;
  state.qrEntryPending = false;
  try {
    const cleanUrl = new URL(window.location.href);
    if (cleanUrl.searchParams.get("workshopQR") === WORKSHOP_QR_TOKEN) {
      cleanUrl.searchParams.delete("workshopQR");
      window.history.replaceState({}, "", cleanUrl);
    }
    const existingActive = activeSessionFor(state.currentUserId);
    if (existingActive && isMemberSummary(existingActive)) {
      await checkActiveLocation();
      return;
    }
    await startSessionFromQr();
  } catch (error) {
    console.error("QR oturum akışı tamamlanamadı:", error);
    toast("QR oturumu başlatılamadı; pano kullanılmaya devam edebilir.", true);
  }
}

async function checkActiveLocation() {
  if (!state.firebaseReady || !state.sessionResetReady || !state.locationReady || !KONUM_KONTROLU_AKTIF || state.locationCheckBusy) return;
  const session = activeSession();
  if (!session || !currentUser()) {
    if (state.qrEntryPending && currentUser()) await processPendingWorkshopQr();
    return;
  }
  if (Date.now() - state.lastLocationCheckAt < 10000) return;
  if (!state.location || !Number.isFinite(Number(state.location.latitude)) || !Number.isFinite(Number(state.location.longitude))) {
    toast("Atölye merkezi bulunamadı; aktif oturum konum doğrulaması yapılamıyor.", true);
    return;
  }
  state.locationCheckBusy = true;
  try {
    const position = await getDevicePosition();
    const distance = distanceMeters(position.coords.latitude, position.coords.longitude, Number(state.location.latitude), Number(state.location.longitude));
    const accuracy = Math.max(0, Number(position.coords.accuracy) || 0);
    state.lastLocationCheckAt = Date.now();
    if (distance - accuracy > MAX_MESAFE_METRE) state.outsideLocationSamples += 1;
    else state.outsideLocationSamples = 0;
    if (state.outsideLocationSamples >= 2 && activeSessionFor(state.currentUserId)) await closeActiveSession(`Atölye alanından yaklaşık ${Math.round(distance)} m uzakta olduğun iki konum kontrolüyle doğrulandı; oturum kapatıldı.`);
  } catch (error) {
    if (Date.now() - state.lastLocationErrorAt > 60000) {
      state.lastLocationErrorAt = Date.now();
      toast(`${error.message} Aktif oturum açık kaldı; konum yeniden kontrol edilecek.`, true);
    }
  } finally {
    state.locationCheckBusy = false;
  }
}

function renderActive() {
  const active = uniqueUsers().filter((user) => state.departmentFilter === "Tümü" || user.department === state.departmentFilter).map((user) => activeSessionFor(user.id)).filter(Boolean).sort((a, b) => sessionStartMs(a) - sessionStartMs(b));
  $("activeCount").textContent = String(active.length); $("activeCountLabel").textContent = `${active.length} KİŞİ`;
  if (!active.length) { const message = state.departmentFilter === "Tümü" ? "Şimdilik atölyede kimse yok" : `${state.departmentFilter} biriminden şu an atölyede kimse yok`; $("activeList").innerHTML = `<div class="empty-state"><span class="empty-icon">⌁</span><strong>${esc(message)}</strong><p>İlk giriş yapan sen olabilirsin.</p></div>`; return; }
  $("activeList").innerHTML = active.map((session) => { const user = state.users.find((person) => person.id === session.userId); return `<div class="member-row"><div class="member-identity"><span class="member-avatar">${esc(initials(user.name))}</span><span><span class="member-name">${esc(user.name)}</span><span class="member-dept">${esc(user.department)}</span></span></div><span class="entry-time">Giriş ${formatTime(session.startedAt)}</span><span class="elapsed-pill">${prettyDuration(durationMs(session))}</span></div>`; }).join("");
}
function renderRanking(now) {
  const filteredUsers = uniqueUsers().filter((user) => state.departmentFilter === "Tümü" || user.department === state.departmentFilter);
  const totals = filteredUsers.map((user) => ({ user, total: totalMs(user.id, now) })).filter(({ total }) => total > 0).sort((a, b) => b.total - a.total || a.user.name.localeCompare(b.user.name, "tr"));
  $("rankingDescription").textContent = state.departmentFilter === "Tümü" ? "Toplam atölye süresine göre" : `${state.departmentFilter} birimi · toplam atölye süresi`;
  if (!totals.length) { $("rankingList").innerHTML = `<div class="empty-state"><span class="empty-icon">✳</span><strong>${filteredUsers.length ? "Henüz çalışma süresi yok" : state.departmentFilter === "Tümü" ? "Henüz takım üyesi yok" : `${esc(state.departmentFilter)} biriminde üye yok`}</strong><p>Çalışma süresi oluştuğunda üyeler burada sıralanır.</p></div>`; return; }
  $("rankingList").innerHTML = totals.map(({ user, total }, index) => `<div class="rank-row"><span class="rank-position">${index + 1}</span><div class="member-identity"><span class="member-avatar">${esc(initials(user.name))}</span><span><span class="member-name">${esc(user.name)}</span><span class="member-dept">${esc(user.department)}</span></span></div><span class="rank-value">${prettyDuration(total)}</span></div>`).join("");
}
function renderDepartmentRanking(now) {
  const medals = ["🥇", "🥈", "🥉"];
  const rows = DEPARTMENTS.map((department) => {
    const members = uniqueUsers().filter((user) => user.department === department);
    return { department, members: members.length, total: members.reduce((sum, user) => sum + totalMs(user.id, now), 0) };
  }).sort((a, b) => b.total - a.total || a.department.localeCompare(b.department, "tr"));
  $("departmentRankingList").innerHTML = rows.map((row, index) => `<button type="button" class="department-rank-row${state.departmentFilter === row.department ? " filtered" : ""}" data-department="${esc(row.department)}" aria-label="${index + 1}. sırada ${esc(row.department)}, ${prettyDuration(row.total)}, ${row.members} üye; kişi sıralamasını filtrele"><span class="department-rank-number">${index + 1}.</span><span class="department-rank-medal" aria-hidden="true">${medals[index] || ""}</span><span class="department-rank-name">${esc(row.department)}</span><strong class="department-rank-time">${prettyDuration(row.total)}</strong><span class="department-rank-members">${row.members} üye</span></button>`).join("");
}
function renderDepartmentSummary(now) {
  const medals = ["🥇", "🥈", "🥉"];
  const rows = DEPARTMENTS.map((department) => {
    const members = uniqueUsers().filter((user) => user.department === department);
    const total = members.reduce((sum, user) => sum + totalMs(user.id, now), 0);
    return { department, members: members.length, total };
  }).sort((a, b) => b.total - a.total || a.department.localeCompare(b.department, "tr"));
  $("departmentSummary").innerHTML = rows.map((row, index) => {
    const selected = state.departmentFilter === row.department;
    return `<button type="button" class="department-total${selected ? " selected" : ""}" data-department="${esc(row.department)}" aria-pressed="${selected}" aria-label="${index + 1}. sırada ${esc(row.department)}, ${prettyDuration(row.total)}, ${row.members} üye; filtrele"><span class="department-total-rank"><span aria-hidden="true">${medals[index] || ""}</span><b>${index + 1}.</b></span><span class="department-total-name">${esc(row.department)}</span><strong>${prettyDuration(row.total)}</strong><small>${row.members} takım üyesi · filtrele</small></button>`;
  }).join("");
}
async function refreshManagerUsers(force = false) {
  if (!canManageWorkshopLocation() || !state.firebaseReady) return;
  if (state.managerRefreshPromise) return state.managerRefreshPromise;
  if (!force && Date.now() - state.managerLastRefresh < 15000) return;
  state.managerRefreshError = "";
  state.managerRefreshPromise = (async () => {
    try {
      const { collection, getDocsFromServer } = state.firestore;
      const snapshot = await getDocsFromServer(collection(state.db, "teams", TEAM_ID, "users"));
      state.managerUsers = snapshot.docs.map((profile) => ({ id: profile.id, ...profile.data() }));
      state.managerLastRefresh = Date.now();
    } catch (error) {
      console.error("Firestore üye listesi alınamadı.", error);
      state.managerRefreshError = "Firestore üye listesi alınamadı. Bağlantıyı kontrol edip yenilemeyi dene.";
      state.managerLastRefresh = Date.now();
    } finally {
      state.managerRefreshPromise = null;
      render();
    }
  })();
  return state.managerRefreshPromise;
}
// Yönetici silme akışının tek kaynağı: sadece seçilen Firestore profilini ve ona bağlı oturumları siler.
async function deleteManagedUser(userId) {
  const user = state.managerUsers?.find((item) => item.id === userId) || state.users.find((item) => item.id === userId);
  const notify = (message, type = "error") => {
    if (typeof showToast === "function") showToast(message, type);
    else window.alert(message);
  };
  if (!user) {
    notify("Silinecek kullanıcı Firestore listesinden bulunamadı. Listeyi yenileyip tekrar deneyin.");
    return;
  }

  const normalizeName = (value) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ı/g, "i").toLocaleLowerCase("tr-TR").replace(/\s+/g, " ").trim();
  const protectedNames = new Set(["esma melike dolmus", "omer alp odabas"]);
  if (protectedNames.has(normalizeName(user.name))) {
    notify("Esma Melike Dolmuş ve Ömer Alp Odabaş hesapları bu panelden silinemez.");
    return;
  }
  if (!state.firebaseReady || !state.db) {
    notify("Firestore bağlantısı hazır değil. Silme işlemi yapılmadı.");
    return;
  }
  if (!confirm(`${user.name} adlı kullanıcının profili ve oturum kayıtları kalıcı olarak silinsin mi?`)) return;

  const usersRef = collection(state.db, "teams", TEAM_ID, "users");
  const sessionsRef = collection(state.db, "teams", TEAM_ID, "sessions");
  try {
    const remoteSessions = await getDocsFromServer(sessionsRef);
    const ownedSessions = remoteSessions.docs.filter((item) => {
      const session = item.data();
      return session.userId === userId || session.profileId === userId;
    });
    for (const sessionDoc of ownedSessions) {
      await deleteDoc(doc(state.db, "teams", TEAM_ID, "sessions", sessionDoc.id));
    }
    await deleteDoc(doc(usersRef, userId));

    state.managerUsers = (state.managerUsers || []).filter((item) => item.id !== userId);
    state.users = state.users.filter((item) => item.id !== userId);
    state.sessions = state.sessions.filter((item) => item.userId !== userId && item.profileId !== userId);
    state.pendingUserWrites?.delete(userId);
    state.knownRemoteUserIds?.delete(userId);
    if (typeof writeLocal === "function") writeLocal();

    const refreshedUsers = await getDocsFromServer(usersRef);
    state.managerUsers = refreshedUsers.docs.map((item) => ({ id: item.id, ...item.data() }));
    if (state.knownRemoteUserIds instanceof Set) {
      state.knownRemoteUserIds.clear();
      for (const remoteUser of state.managerUsers) state.knownRemoteUserIds.add(remoteUser.id);
    }
    if (typeof refreshManagerUsers === "function") await refreshManagerUsers(true);
    if (typeof writeLocal === "function") writeLocal();
    render();
    notify(`${user.name} ve kendisine ait oturum kayıtları silindi.`, "success");
  } catch (error) {
    console.error("Yönetici kullanıcı silme işlemi başarısız:", error);
    const message = error?.message || "Bilinmeyen Firestore hatası.";
    notify(`Kayıt silinemedi: ${message}`);
  }
}

const normalizeCleanupName = (value) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ı/g, "i").toLocaleLowerCase("tr-TR").replace(/\s+/g, " ").trim();
const protectedCleanupNames = new Set(["esma melike dolmus", "omer alp odabas"]);
function isNurayProfile(user) {
  const names = [user?.name, user?.adSoyad].map(normalizeCleanupName);
  return !names.some((name) => protectedCleanupNames.has(name)) && names.includes("nuray");
}

function removeNurayFromLocalState() {
  const arrays = [state.users, state.managerUsers].filter(Array.isArray);
  const targetIds = new Set(arrays.flat().filter(isNurayProfile).map((user) => user.id).filter(Boolean));
  let changed = false;
  for (const users of arrays) {
    const filtered = users.filter((user) => !isNurayProfile(user));
    if (filtered.length !== users.length) {
      users.splice(0, users.length, ...filtered);
      changed = true;
    }
  }
  if (Array.isArray(state.sessions)) {
    const filteredSessions = state.sessions.filter((session) => !targetIds.has(session.userId) && !targetIds.has(session.profileId) && ![session.userName, session.name, session.adSoyad].some((name) => normalizeCleanupName(name) === "nuray"));
    if (filteredSessions.length !== state.sessions.length) {
      state.sessions = filteredSessions;
      changed = true;
    }
  }
  for (const id of targetIds) {
    state.pendingUserWrites?.delete(id);
    state.knownRemoteUserIds?.delete(id);
  }
  if (changed && typeof writeLocal === "function") writeLocal();
}

// Açılışta hedef profilleri ve yalnızca bu profillere ait oturumları sunucudan temizle.
let nurayStartupCleanupStarted = false;
async function cleanupNurayRecordsOnStartup() {
  if (nurayStartupCleanupStarted || !state.firebaseReady || !state.db) return;
  nurayStartupCleanupStarted = true;
  try {
    const usersRef = collection(state.db, "teams", TEAM_ID, "users");
    const sessionsRef = collection(state.db, "teams", TEAM_ID, "sessions");
    const [remoteUsers, remoteSessions] = await Promise.all([
      getDocsFromServer(usersRef),
      getDocsFromServer(sessionsRef)
    ]);
    const targets = remoteUsers.docs.filter((item) => {
      const data = item.data();
      const matchingNames = [data.name, data.adSoyad].map(normalizeCleanupName);
      return matchingNames.includes("nuray") && !matchingNames.some((name) => protectedCleanupNames.has(name));
    });
    if (!targets.length) return;

    const targetIds = new Set(targets.map((item) => item.id));
    const relatedSessions = remoteSessions.docs.filter((item) => {
      const session = item.data();
      return targetIds.has(session.userId) || targetIds.has(session.profileId);
    });
    for (const session of relatedSessions) {
      await deleteDoc(doc(state.db, "teams", TEAM_ID, "sessions", session.id));
    }
    for (const target of targets) {
      await deleteDoc(doc(usersRef, target.id));
    }

    state.users = state.users.filter((user) => !targetIds.has(user.id) && !isNurayProfile(user));
    if (Array.isArray(state.managerUsers)) state.managerUsers = state.managerUsers.filter((user) => !targetIds.has(user.id) && !isNurayProfile(user));
    state.sessions = state.sessions.filter((session) => !targetIds.has(session.userId) && !targetIds.has(session.profileId));
    for (const id of targetIds) {
      state.pendingUserWrites?.delete(id);
      state.knownRemoteUserIds?.delete(id);
    }
    if (typeof writeLocal === "function") writeLocal();
    if (typeof refreshManagerUsers === "function") await refreshManagerUsers(true);
    render();
  } catch (error) {
    console.error("Nuray hesaplarının açılış temizliği başarısız:", error);
    nurayStartupCleanupStarted = false;
  }
}

const nurayCleanupWait = window.setInterval(() => {
  if (!state.firebaseReady || !state.db) return;
  window.clearInterval(nurayCleanupWait);
  cleanupNurayRecordsOnStartup();
}, 500);

function renderManagerPanel(now = Date.now()) {
  removeNurayFromLocalState();
  if (state.firebaseReady) cleanupNurayRecordsOnStartup();
  const panel = $("managerPanel");
  if (!panel) return;
  const authorized = canManageWorkshopLocation();
  panel.hidden = !authorized;
  if (!authorized) return;
  const list = $("managerUserList");
  if (!state.firebaseReady) {
    list.innerHTML = '<div class="manager-empty">Yönetim işlemleri için Firestore bağlantısı bekleniyor.</div>';
    return;
  }
  if (state.managerRefreshPromise) {
    list.innerHTML = '<div class="manager-empty">Üyeler Firestore’dan yükleniyor…</div>';
    return;
  }
  if (state.managerRefreshError && now - state.managerLastRefresh < 15000) {
    list.innerHTML = `<div class="manager-empty">${esc(state.managerRefreshError)} <button class="manager-action manager-close-action" type="button" data-manager-action="refresh">Yenile</button></div>`;
    return;
  }
  if (now - state.managerLastRefresh >= 15000) {
    list.innerHTML = '<div class="manager-empty">Üyeler Firestore’dan yenileniyor…</div>';
    void refreshManagerUsers();
    return;
  }
  const members = [...state.managerUsers].sort((a, b) => String(a.name || a.nameKey || "").localeCompare(String(b.name || b.nameKey || ""), "tr-TR"));
  if (!members.length) { list.innerHTML = '<div class="manager-empty">Kayıtlı üye bulunamadı.</div>'; return; }
  list.innerHTML = members.map((user) => {
    const isFounder = user.id === state.currentUserId || canManageWorkshopLocation(user);
    const active = activeSessionFor(user.id);
    const displayName = user.name || user.nameKey || "İsimsiz kayıt";
    const closeButton = active
      ? '<span class="manager-inactive-label">Konumla otomatik kapanacak</span>'
      : '<span class="manager-inactive-label">Açık oturum yok</span>';
    const deleteButton = isFounder
      ? '<button class="manager-action manager-delete-action" type="button" disabled title="Kurucu hesabı silinemez">Kurucu hesabı korunuyor</button>'
      : `<button class="manager-action manager-delete-action" type="button" data-manager-action="delete" data-user-id="${esc(user.id)}">Kaydı Sil</button>`;
    return `<article class="manager-user-row"><div class="manager-user-identity"><span class="manager-avatar">${esc(initials(displayName))}</span><div><strong>${esc(displayName)}</strong><span>${esc(user.department || "Birim belirtilmemiş")} · Toplam ${esc(prettyDuration(totalMs(user.id, now)))}</span><small>${active ? `Atölyeye giriş: ${esc(formatTime(active.startedAt))}` : "Şu anda aktif oturum yok"}</small></div></div><div class="manager-user-actions">${closeButton}${deleteButton}</div></article>`;
  }).join("");
}
async function deleteManagedUser(userId) {
  if (!canManageWorkshopLocation()) { toast("Bu işlem yalnızca kurucu tarafından yapılabilir.", true); return; }
  const user = state.managerUsers?.find((item) => item.id === userId) || state.users.find((item) => item.id === userId);
  if (!user) { toast("Üye kaydı bulunamadı; liste yenilendi.", true); render(); return; }
  if (user.id === state.currentUserId || canManageWorkshopLocation(user)) { toast("Kurucu hesabı silinemez.", true); return; }
  if (!state.firebaseReady || !state.usersSnapshotReady || !state.sessionsSnapshotReady) { toast("Kayıtları Firestore’dan yüklemeyi bekle, sonra yeniden dene.", true); return; }
  if (!window.confirm(`${user.name} adlı üyenin profilini ve tüm oturum kayıtlarını kalıcı olarak silmek istiyor musun?`)) return;
  // Delete only documents whose stored owner is exactly the selected profile.
  const relatedSessions = state.sessions.filter((session) => session.userId === user.id);
  try {
    await state.writeQueue;
    state.pendingUserDeletes.add(user.id); state.deletedUserIds.add(user.id); state.pendingUserWrites.delete(user.id);
    relatedSessions.forEach((session) => { state.pendingSessionDeletes.add(session.id); state.deletedSessionIds.add(session.id); });
    saveLocal();
    const { deleteDoc, doc } = state.firestore;
    await Promise.all([
      ...relatedSessions.map((session) => deleteDoc(doc(dbCollection("sessions"), session.id))),
      deleteDoc(doc(dbCollection("users"), user.id))
    ]);
    const { collection, getDocsFromServer } = state.firestore;
    const refreshedUsers = await getDocsFromServer(collection(state.db, "teams", TEAM_ID, "users"));
    if (refreshedUsers.docs.some((profile) => profile.id === user.id)) throw new Error("Silinen profil Firestore listesinden henüz düşmedi.");
    relatedSessions.forEach((session) => { state.pendingSessionDeletes.delete(session.id); state.deletedSessionIds.add(session.id); });
    state.pendingUserDeletes.delete(user.id); state.pendingUserWrites.delete(user.id); state.deletedUserIds.add(user.id); state.knownRemoteUserIds.delete(user.id);
    state.sessions = state.sessions.filter((session) => session.userId !== user.id);
    state.users = refreshedUsers.docs
      .map((profile) => ({ id: profile.id, ...profile.data() }))
      .filter((profile) => !state.deletedUserIds.has(profile.id) && !state.pendingUserDeletes.has(profile.id));
    state.knownRemoteUserIds = new Set(state.users.map((profile) => profile.id));
    if (state.deviceOwnerId === user.id) state.deviceOwnerId = null;
    saveLocal(); render(); toast(`${user.name} ve ${relatedSessions.length} oturum kaydı silindi.`);
  } catch (error) {
    console.error("Üye kaydı silinemedi.", error); setSync("error", "Silme başarısız");
    toast("Kayıt silinemedi. Bağlantıyı kontrol edip yeniden dene.", true);
  }
}
async function terminateManagedSessions(userId) {
  if (!canManageWorkshopLocation()) { toast("Bu işlem yalnızca kurucu tarafından yapılabilir.", true); return; }
  if (!state.firebaseReady || !state.usersSnapshotReady || !state.sessionsSnapshotReady) { toast("Kayıtları Firestore’dan yüklemeyi bekle, sonra yeniden dene.", true); return; }
  const user = state.users.find((item) => item.id === userId);
  if (!user) { toast("Üye kaydı bulunamadı; liste yenilendi.", true); render(); return; }
  const activeSessions = activeSessionsFor(user.id);
  if (!activeSessions.length) { toast("Bu üyenin açık oturumu yok."); render(); return; }
  const endedAt = new Date(); const endMs = endedAt.getTime(); const todayKey = localDateKey(endedAt);
  activeSessions.forEach((session) => {
    const elapsed = Math.max(0, endMs - sessionStartMs(session));
    if (isMemberSummary(session)) {
      session.totalMs = Math.max(0, Number(session.totalMs) || 0) + elapsed;
      session.dailyTotals = { ...(session.dailyTotals || {}), [todayKey]: Math.max(0, Number(session.dailyTotals?.[todayKey]) || 0) + elapsed };
    }
    session.endedAt = endedAt;
  });
  saveLocal(); render();
  const results = await Promise.all(activeSessions.map((session) => saveSession(session)));
  if (results.some((result) => result === false)) { toast("Oturum cihazda kapatıldı; Firestore eşitlemesi yeniden denenecek.", true); return; }
  render(); toast(`${user.name} adlı üyenin oturumu sonlandırıldı.`);
}
function setDepartmentFilter(department) {
  state.departmentFilter = department;
  document.querySelectorAll(".department-filter").forEach((button) => {
    const selected = button.dataset.department === department;
    button.classList.toggle("active", selected); button.setAttribute("aria-pressed", String(selected));
  });
  const now = Date.now(); renderDepartmentSummary(now); renderActive(); renderDepartmentRanking(now); renderRanking(now);
}
function renderContent() {
  const user = currentUser(); const session = activeSession(); const now = Date.now(); const activeCard = $("checkCard");
  if (user) {
    $("headerName").textContent = user.name.split(" ")[0]; $("avatarInitials").textContent = initials(user.name); $("greeting").innerHTML = `Merhaba, ${esc(user.name.split(" ")[0])}<span>.</span>`; $("welcomeSub").textContent = `${user.department} birimi · Bugünkü çalışmana hoş geldin.`; $("departmentPill").textContent = user.department.toLocaleUpperCase("tr-TR");
  } else { $("headerName").textContent = "Misafir"; $("avatarInitials").textContent = "HH"; $("greeting").innerHTML = `Merhaba<span>.</span>`; $("welcomeSub").textContent = "Atölye çalışmalarını takip etmeye hazır mısın?"; $("departmentPill").textContent = "BİRİMİN"; }
  const isCheckedIn = Boolean(session);
  if (isCheckedIn) {
    activeCard.classList.add("is-active"); $("statusKicker").textContent = "ATÖLYEDE GEÇEN SÜRE"; $("statusTitle").textContent = "Atölyedesin, kolay gelsin!"; $("statusDetail").textContent = `Giriş saatin ${formatTime(session.startedAt)} · Çıkış konumunla otomatik yapılacak`; $("timer").textContent = prettyDuration(durationMs(session, now)); $("timerCaption").innerHTML = "GÜN&nbsp;&nbsp;&nbsp; SAAT&nbsp;&nbsp;&nbsp; DAKİKA"; $("lastAction").textContent = `Giriş: ${formatTime(session.startedAt)}`;
  } else {
    activeCard.classList.remove("is-active"); $("statusKicker").textContent = "ATÖLYE DURUMUN"; $("statusTitle").textContent = user ? "Şu an atölyede değilsin" : "Henüz giriş yapmadın"; $("statusDetail").textContent = state.qrEntryPending ? "Konum kontrolü arka planda sürüyor; bu sırada panoyu kullanabilirsin." : user ? "Atölye QR bağlantısıyla konumunu doğrulayıp oturum başlatabilirsin." : "Atölye QR oturumu için önce hesabına giriş yap."; $("timer").textContent = "0 gün 0 saat 0 dakika"; $("timerCaption").innerHTML = "GÜN&nbsp;&nbsp;&nbsp; SAAT&nbsp;&nbsp;&nbsp; DAKİKA"; $("lastAction").textContent = state.qrEntryPending ? "Konum kontrolü arka planda" : user ? "Atölye QR bağlantısı bekleniyor" : "Hesap girişi bekleniyor";
  }
  const total = user ? totalMs(user.id, now) : 0; $("totalTime").textContent = prettyDuration(total);
  const todays = user ? todayTotalMs(user.id, now) : 0; $("todayTime").textContent = prettyDuration(todays);
  $("todayDate").textContent = new Intl.DateTimeFormat("tr-TR", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
  $("locationText").textContent = state.location ? `Kayıtlı · ±${Number(state.location.accuracy || 0)} m GPS doğruluğu` : "Önce atölye GPS konumunu ayarla"; $("locationState").textContent = state.location ? `${MAX_MESAFE_METRE} M SINIR` : "KONUM GEREKLİ";
  $("setLocationButton").hidden = !canManageWorkshopLocation(user);
  $("setLocationButton").disabled = !canManageWorkshopLocation(user);
  $("setLocationButton").textContent = state.location ? "Atölye Konumunu Güncelle" : "Şu Anki Konumumu Atölye Olarak Ayarla";
  $("accountSignOut").hidden = !user;
  renderDepartmentSummary(now); renderActive(); renderDepartmentRanking(now); renderRanking(now); renderManagerPanel(now);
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
  readLocal();
  setTheme(localStorage.getItem("hicazTheme") || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));
  // Location lookup starts after startup/login; it does not delay dashboard controls.
  state.qrEntryPending = true;
  $("authForm").addEventListener("submit", handleAuth); $("themeToggle").addEventListener("click", () => setTheme(document.body.classList.contains("light") ? "dark" : "light")); $("modalClose").addEventListener("click", closeAuth);
  document.querySelectorAll(".auth-tab").forEach((tab) => tab.addEventListener("click", () => switchMode(tab.dataset.mode)));
  document.querySelectorAll(".tab").forEach((tab) => tab.addEventListener("click", () => setTab(tab.dataset.tab)));
  document.querySelectorAll(".ranking-switch-button").forEach((button) => button.addEventListener("click", () => setRankingView(button.dataset.rankingView)));
  $("departmentRankingList").addEventListener("click", (event) => { const row = event.target.closest(".department-rank-row"); if (row) { setDepartmentFilter(row.dataset.department); setRankingView("people"); } });
  document.querySelectorAll(".department-filter").forEach((button) => button.addEventListener("click", () => setDepartmentFilter(button.dataset.department)));
  $("departmentSummary").addEventListener("click", (event) => { const card = event.target.closest(".department-total"); if (card) setDepartmentFilter(card.dataset.department); });
  $("profileButton").addEventListener("click", () => openAuth(state.users.length ? "login" : "register", true));
  $("accountSignOut").addEventListener("click", () => { $("managerPanel").hidden = true; signOut(); });
  $("managerUserList").addEventListener("click", (event) => {
    const button = event.target.closest("[data-manager-action]");
    if (!button || button.disabled) return;
    const { managerAction, userId } = button.dataset;
    button.disabled = true;
  const action = managerAction === "refresh" ? refreshManagerUsers(true) : managerAction === "delete" ? deleteManagedUser(userId) : Promise.resolve();
    action.finally(() => { if (button.isConnected) button.disabled = false; });
  });
  $("setLocationButton").addEventListener("click", setWorkshopLocation);
  $("pinRecoveryButton").addEventListener("click", () => { $("pinRecoveryBox").hidden = false; $("resetName").focus(); }); $("resetPinSubmit").addEventListener("click", resetPin);
  $("fullName").addEventListener("input", (event) => { if (state.authMode === "login") event.currentTarget.value = event.currentTarget.value.slice(0, 60); });
  $("pin").addEventListener("input", (event) => { event.currentTarget.value = event.currentTarget.value.replace(/\D/g, "").slice(0, 4); });
  $("resetPin").addEventListener("input", (event) => { event.currentTarget.value = event.currentTarget.value.replace(/\D/g, "").slice(0, 4); });
  $("todayDate").textContent = new Intl.DateTimeFormat("tr-TR", { weekday: "long", day: "numeric", month: "long" }).format(new Date()); render(); state.timerHandle = setInterval(render, 1000);
  const safelyCheckLocation = () => { void checkActiveLocation().catch((error) => console.error("Konum kontrolü tamamlanamadı:", error)); };
  state.locationMonitorHandle = setInterval(safelyCheckLocation, LOCATION_CHECK_INTERVAL_MS);
  document.addEventListener("visibilitychange", () => { try { if (document.visibilityState === "visible") safelyCheckLocation(); } catch (error) { console.error("Görünürlük konum kontrolü başlatılamadı:", error); } });
  window.addEventListener("focus", () => { try { safelyCheckLocation(); } catch (error) { console.error("Odak konum kontrolü başlatılamadı:", error); } });
  const cached = currentUser(); if (!cached) openAuth(state.users.length ? "login" : "register"); else { $("authModal").hidden = true; }
  connectFirebase();
}
function render() {
  try { renderContent(); }
  catch (error) { console.error("Pano güncellenemedi:", error); }
}
try { boot(); }
catch (error) { console.error("Uygulama başlatılamadı:", error); }
