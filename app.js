// ── Firebase kurulumu ─────────────────────────────────────────────────────
const firebaseConfig = {
  apiKey: "AIzaSyDr4KeH6vbqy4GXzdk7TxfMI481SWi5BPg",
  authDomain: "hicaz-atolye.firebaseapp.com",
  projectId: "hicaz-atolye",
  storageBucket: "hicaz-atolye.firebasestorage.app",
  messagingSenderId: "954040163950",
  appId: "1:954040163950:web:9d63a01b59e7ebd498d07f",
  measurementId: "G-3S0TL3WZSM"
};

const MAX_MESAFE_METRE = 200;
const MAX_WORKSHOP_FIX_ACCURACY_METRES = 100;
// Koordinatları atölye konumuna göre doldurun; null değerler varsayılanı devre dışı bırakır.
const DEFAULT_WORKSHOP_LOCATION = { latitude: 41.2137952, longitude: 32.6534254, accuracy: 25, source: "default" };
const KONUM_KONTROLU_AKTIF = true;
const WORKSHOP_QR_TOKEN = "hicaz-hyperloop";
const LOCATION_CHECK_INTERVAL_MS = 30000;
const HEARTBEAT_INTERVAL_MS = 60000;
const SESSION_STALE_MS = 5 * 60 * 1000;
const AUTO_START_MIN_INTERVAL_MS = 20000;
const SERVER_READ_TIMEOUT_MS = 5000;
const SERVER_WRITE_TIMEOUT_MS = 15000;

function withTimeout(promise, ms, label = "timeout") {
  return new Promise((resolve, reject) => {
    const handle = setTimeout(() => reject(new Error(label)), ms);
    Promise.resolve(promise).then(
      (value) => { clearTimeout(handle); resolve(value); },
      (error) => { clearTimeout(handle); reject(error); }
    );
  });
}

const STORAGE_KEY = "hicazAtolye_v1";
const DEVICE_ID_KEY = "hicazAtolye_deviceId";
const TEAM_ID = "hicaz-hyperloop";
const $ = (id) => document.getElementById(id);
const DEPARTMENTS = ["Yazılım", "Elektronik", "Mekanik"];

const state = {
  users: [],
  sessions: [],
  currentUserId: null,
  rememberMe: true,
  deviceOwnerId: null,
  deviceId: null,
  knownRemoteUserIds: new Set(),
  knownRemoteSessionIds: new Set(),
  deletedUserIds: new Set(),
  deletedSessionIds: new Set(),
  pendingUserDeletes: new Set(),
  pendingSessionDeletes: new Set(),
  pendingUserWrites: new Set(),
  userIdAliases: {},
  activeSessionId: null,
  location: null,
  departmentFilter: "Tümü",
  authMode: "register",
  db: null,
  auth: null,
  firestore: null,
  firebaseReady: false,
  usersSnapshotReady: false,
  sessionsSnapshotReady: false,
  cleanupPromise: null,
  checkBusy: false,
  autoStartBusy: false,
  timerHandle: null,
  toastHandle: null,
  writeQueue: Promise.resolve(),
  managerUsers: [],
  qrEntryPending: false,
  qrEntryBusy: false,
  qrRetryHandle: null,
  qrActionCompleted: false,
  qrResultMessage: "",
  qrPositionPromise: null,
  firebaseConnecting: true,
  locationReady: false,
  locationCheckBusy: false,
  outsideLocationSamples: 0,
  lastLocationCheckAt: 0,
  lastLocationErrorAt: 0,
  locationMonitorHandle: null,
  managerRefreshPromise: null,
  managerRefreshError: "",
  managerLastRefresh: 0,
  dirtySessionIds: new Set(),
  lastAutoStartAttemptAt: 0,
  heartbeatHandle: null
};

const RETIRED_USER_IDS = ["57275721-4ce6-4b23-b78a-57741027f086", "a5cff2a2-f789-42a1-bf22-afca68f4d242"];
const PRESERVED_PROFILE_IDS = ["7a5d69de-8e16-40fe-8511-acf5e7f78d8f", "c5963261-3840-49a4-922a-d559d024d1a9", "308bcf06-9084-4c9b-97e9-814941520829"];
const FOUNDER_PROFILE_IDS = ["7a5d69de-8e16-40fe-8511-acf5e7f78d8f", "c5963261-3840-49a4-922a-d559d024d1a9"];

const esc = (value = "") => String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const initials = (name = "") => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toLocaleUpperCase("tr-TR") || "HH";
const currentUser = () => state.users.find((user) => user.id === state.currentUserId) || null;
const normalizeName = (value) => String(value || "").normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("tr-TR").normalize("NFD").replace(/\p{M}/gu, "").replace(/ı/g, "i");
const cleanDisplayName = (value) => String(value || "").normalize("NFKC").trim().replace(/\s+/gu, " ");
const stableUserDocumentId = (nameKey) => `member-${[...new TextEncoder().encode(normalizeName(nameKey))].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
const FOUNDER_DOC_ID = stableUserDocumentId("esma melike dolmus");
const normalizedProfileName = (user) => normalizeName(user?.nameKey || user?.name || "");
const canManageWorkshopLocation = (user = currentUser()) => Boolean(user && (normalizedProfileName(user) === "esma melike dolmus" || FOUNDER_PROFILE_IDS.includes(user.id) || user.id === FOUNDER_DOC_ID));
const isApprovedCaptain = (user = currentUser()) => Boolean(user && (canManageWorkshopLocation(user) || user.captainApproved === true));
const canUpdateWorkshopLocation = (user = currentUser()) => Boolean(user && (canManageWorkshopLocation(user) || isApprovedCaptain(user)));
function isValidWorkshopLocation(location) {
  const latitude = Number(location?.latitude);
  const longitude = Number(location?.longitude);
  return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
}
function configuredDefaultWorkshopLocation() {
  return isValidWorkshopLocation(DEFAULT_WORKSHOP_LOCATION) ? { ...DEFAULT_WORKSHOP_LOCATION } : null;
}
function lastKnownWorkshopLocation() {
  return isValidWorkshopLocation(state.location) ? { ...state.location, source: state.location.source || "local-cache" } : null;
}
const canViewRanking = (user = currentUser()) => Boolean(canManageWorkshopLocation(user) || isApprovedCaptain(user));
const displayProfileName = (user) => {
  const name = cleanDisplayName(user?.name);
  if (!name) return "";
  const key = normalizedProfileName(user);
  return normalizeName(name) === key ? name : cleanDisplayName(user?.nameKey).replace(/(^|\s)\p{L}/gu, (match) => match.toLocaleUpperCase("tr-TR"));
};
const canonicalUserId = (id) => {
  const seen = new Set();
  let current = id;
  while (state.userIdAliases[current] && !seen.has(current)) {
    seen.add(current);
    current = state.userIdAliases[current];
  }
  return current;
};
const uniqueUsers = (users = state.users) => {
  const seen = new Set();
  return users.filter((user) => {
    const keys = [user.id && `id:${user.id}`, normalizedProfileName(user) && `name:${normalizedProfileName(user)}`].filter(Boolean);
    if (keys.some((key) => seen.has(key))) return false;
    keys.forEach((key) => seen.add(key));
    return true;
  });
};
const memberSessionId = (userId) => `member-total-${userId}`;
const isMemberSummary = (session) => session?.recordType === "member-summary" || session?.id === memberSessionId(session?.userId);

function canonicalizeProfiles(profiles = state.users) {
  const groups = new Map();
  const invalid = [];
  profiles.forEach((profile) => {
    if (profile?.id && (state.deletedUserIds.has(profile.id) || state.pendingUserDeletes.has(profile.id))) return;
    const name = displayProfileName(profile);
    const nameKey = normalizedProfileName(profile);
    if (!profile?.id || !name || !nameKey || !DEPARTMENTS.includes(profile.department)) {
      if (profile?.id) invalid.push(profile.id);
      return;
    }
    if (!groups.has(nameKey)) groups.set(nameKey, []);
    groups.get(nameKey).push({ ...profile, name, nameKey });
  });
  const canonical = [];
  const score = (user) => state.sessions
    .filter((session) => session.userId === user.id && !isZeroDurationSession(session))
    .reduce((sum, session) => sum + durationMs(session), 0);
  for (const [, group] of groups) {
    group.sort((a, b) =>
      score(b) - score(a) ||
      Number(Boolean(b.pinHash)) - Number(Boolean(a.pinHash)) ||
      (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0) ||
      String(a.id).localeCompare(String(b.id))
    );
    const winner = { ...group[0] };
    canonical.push(winner);
    for (const duplicate of group.slice(1)) {
      state.userIdAliases[duplicate.id] = winner.id;
      state.deletedUserIds.add(duplicate.id);
      state.pendingUserDeletes.add(duplicate.id);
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

const asDate = (value) => {
  try {
    if (value == null || value === "") return new Date(NaN);
    if (value instanceof Date) return Number.isFinite(value.getTime()) ? new Date(value.getTime()) : new Date(NaN);
    if (typeof value?.toDate === "function") {
      const converted = value.toDate();
      return converted instanceof Date && Number.isFinite(converted.getTime()) ? converted : new Date(NaN);
    }
    if (typeof value === "object" && typeof value.seconds === "number" && Number.isFinite(value.seconds)) {
      const ms = value.seconds * 1000 + Math.floor((Number(value.nanoseconds) || 0) / 1e6);
      return Number.isFinite(ms) ? new Date(ms) : new Date(NaN);
    }
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) ? parsed : new Date(NaN);
  } catch {
    return new Date(NaN);
  }
};
const safeDateOrNull = (value) => {
  const date = asDate(value);
  return date instanceof Date && Number.isFinite(date.getTime()) ? new Date(date.getTime()) : null;
};
const toValidDate = (value) => {
  const date = safeDateOrNull(value);
  return date && Number.isFinite(date.getTime()) ? date : null;
};
const sessionStartMs = (session) => {
  for (const candidate of [session?.startedAt, session?.startTime, session?.sessionStartTime]) {
    if (candidate == null || candidate === "" || candidate === 0) continue;
    const date = safeDateOrNull(candidate);
    if (date) return date.getTime();
  }
  return NaN;
};
const formatTime = (value) => {
  const date = safeDateOrNull(value);
  return date ? new Intl.DateTimeFormat("tr-TR", { hour: "2-digit", minute: "2-digit" }).format(date) : "--:--";
};
const durationMs = (session, now = Date.now()) => {
  const start = sessionStartMs(session);
  if (isMemberSummary(session)) {
    const saved = Math.max(0, Number(session.totalMs) || 0);
    return session?.endedAt || !Number.isFinite(start) ? saved : saved + Math.max(0, now - start);
  }
  const endDate = session?.endedAt ? safeDateOrNull(session.endedAt) : null;
  const end = endDate ? endDate.getTime() : now;
  return Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : 0;
};
const totalMs = (userId, now = Date.now()) => state.sessions
  .filter((session) => canonicalUserId(session.userId) === canonicalUserId(userId))
  .reduce((sum, session) => sum + durationMs(session, now), 0);
const localDateKey = (value) => {
  const date = safeDateOrNull(value);
  if (!date) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const dayStartMs = (now = Date.now()) => {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};
const activeSessionTodayMs = (session, now = Date.now()) => {
  const start = sessionStartMs(session);
  return Number.isFinite(start) && !session?.endedAt ? Math.max(0, now - Math.max(start, dayStartMs(now))) : 0;
};
const sessionClockMs = (session, now = Date.now()) => (session && !session.endedAt ? activeSessionTodayMs(session, now) : 0);
const prettyDuration = (ms) => {
  const safeMs = Number.isFinite(Number(ms)) ? Math.max(0, Number(ms)) : 0;
  const minutes = Math.floor(safeMs / 60000);
  return `${Math.floor(minutes / 1440)} gün ${Math.floor(minutes / 60) % 24} saat ${minutes % 60} dakika`;
};
const clockDuration = (ms) => {
  const seconds = Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
};

function sessionFingerprint(session) {
  const start = sessionStartMs(session);
  const endDate = session.endedAt ? safeDateOrNull(session.endedAt) : null;
  const end = endDate ? endDate.getTime() : (session.endedAt ? "closed" : "active");
  const summary = isMemberSummary(session);
  const daily = session.dailyTotals && typeof session.dailyTotals === "object" ? session.dailyTotals : {};
  const sortedDaily = JSON.stringify(Object.keys(daily).sort().map((key) => [key, Number(daily[key]) || 0]));
  return `${canonicalUserId(session.userId)}|${summary ? "summary" : "visit"}|${start}|${end}|${summary ? Number(session.totalMs) || 0 : ""}|${summary ? sortedDaily : ""}`;
}
function deduplicateSessions(sessions) {
  const seen = new Set();
  const result = [];
  for (const session of sessions) {
    const key = sessionFingerprint(session);
    if (seen.has(key)) {
      state.deletedSessionIds.add(session.id);
      state.pendingSessionDeletes.add(session.id);
      continue;
    }
    seen.add(key);
    result.push(session);
  }
  return result;
}
const activeSessionsFor = (userId) => {
  if (!userId) return [];
  const target = canonicalUserId(userId);
  return state.sessions
    .filter((item) => item && canonicalUserId(item.userId) === target && !item.endedAt && item.activeSession !== false && item.isInside !== false && Number.isFinite(sessionStartMs(item)))
    .sort((a, b) => Number(isMemberSummary(b)) - Number(isMemberSummary(a)) || sessionStartMs(a) - sessionStartMs(b));
};
const activeSessionFor = (userId) => activeSessionsFor(userId)[0] || null;
const activeSession = () => {
  const session = activeSessionFor(state.currentUserId);
  state.activeSessionId = session?.id || null;
  return session;
};

function readLocal() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    state.users = Array.isArray(saved.users) ? saved.users : [];
    state.users.forEach((user) => { delete user.email; delete user.emailKey; });
    state.sessions = Array.isArray(saved.sessions) ? saved.sessions.filter((session) => session && typeof session === "object" && session.id) : [];
    state.rememberMe = saved.rememberMe !== false;
    state.currentUserId = state.rememberMe ? (saved.currentUserId || null) : null;
    state.knownRemoteUserIds = new Set(saved.knownRemoteUserIds || []);
    state.knownRemoteSessionIds = new Set(saved.knownRemoteSessionIds || []);
    state.deletedUserIds = new Set(saved.deletedUserIds || []);
    state.deletedSessionIds = new Set(saved.deletedSessionIds || []);
    state.pendingUserDeletes = new Set((saved.pendingUserDeletes || []).filter((id) => state.deletedUserIds.has(id)));
    state.pendingSessionDeletes = new Set((saved.pendingSessionDeletes || []).filter((id) => state.deletedSessionIds.has(id)));
    state.pendingUserWrites = new Set(saved.pendingUserWrites || []);
    state.userIdAliases = saved.userIdAliases || {};
    RETIRED_USER_IDS.forEach((id) => { state.deletedUserIds.add(id); state.pendingUserDeletes.add(id); });
    PRESERVED_PROFILE_IDS.forEach((id) => { state.deletedUserIds.delete(id); state.pendingUserDeletes.delete(id); });
    state.activeSessionId = saved.activeSessionId || null;
    state.location = saved.location || null;
    state.deviceId = localStorage.getItem(DEVICE_ID_KEY);
    if (!state.deviceId) {
      state.deviceId = crypto.randomUUID ? crypto.randomUUID() : `d-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(DEVICE_ID_KEY, state.deviceId);
    }
    state.deviceOwnerId = saved.deviceOwnerId || saved.currentUserId || state.users.find((user) => user.deviceId === state.deviceId)?.id || state.users[0]?.id || null;
    const savedActive = saved.activeSession && typeof saved.activeSession === "object" ? saved.activeSession : null;
    const savedActiveUserId = savedActive?.userId ? canonicalUserId(savedActive.userId) : (saved.isInside ? canonicalUserId(state.currentUserId || state.deviceOwnerId) : null);
    const savedActiveDate = toValidDate(saved.sessionStartTime ?? savedActive?.sessionStartTime ?? savedActive?.startedAt ?? savedActive?.startTime);
    const savedActiveStart = savedActiveDate ? savedActiveDate.getTime() : NaN;
    if (savedActive && (saved.isInside || savedActive.isInside || savedActive.activeSession) && savedActiveUserId && Number.isFinite(savedActiveStart) &&
      !state.sessions.some((session) => canonicalUserId(session.userId) === savedActiveUserId && !session.endedAt && Number.isFinite(sessionStartMs(session)))) {
      const revivedId = savedActive.id || memberSessionId(savedActiveUserId);
      const existingIndex = state.sessions.findIndex((session) => session.id === revivedId);
      const existing = existingIndex >= 0 ? state.sessions[existingIndex] : null;
      const existingStart = existing ? sessionStartMs(existing) : NaN;
      if (!existing || !Number.isFinite(existingStart) || existingStart < savedActiveStart) {
        const revived = {
          ...savedActive,
          id: revivedId,
          userId: savedActiveUserId,
          startedAt: savedActiveStart,
          startTime: savedActiveStart,
          sessionStartTime: savedActiveStart,
          sessionDate: saved.sessionDate || savedActive.sessionDate || localDateKey(savedActiveDate),
          recordType: "member-summary",
          totalMs: Math.max(0, Number(savedActive.totalMs) || 0),
          dailyTotals: savedActive.dailyTotals || {},
          endedAt: null,
          activeSession: true,
          isInside: true
        };
        if (existing) state.sessions[existingIndex] = { ...existing, ...revived };
        else state.sessions.push(revived);
      }
    }
    state.sessions.forEach((session) => normalizeSessionTimes(session));
    canonicalizeProfiles();
    state.sessions = deduplicateSessions(state.sessions);
    saveLocal();
  } catch {
    state.users = [];
    state.sessions = [];
    state.currentUserId = null;
    state.activeSessionId = null;
  }
}

function saveLocal() {
  try {
    state.sessions.forEach((session) => {
      const startedAt = sessionStartMs(session);
      const isActive = !session.endedAt && Number.isFinite(startedAt);
      session.activeSession = isActive;
      session.isInside = isActive;
      session.sessionStartTime = isActive ? startedAt : null;
      session.sessionDate = isActive ? localDateKey(new Date(startedAt)) : (session.sessionDate || (Number.isFinite(startedAt) ? localDateKey(new Date(startedAt)) : ""));
    });
    const activeUserId = state.currentUserId || state.deviceOwnerId;
    const active = activeSessionFor(activeUserId);
    const startTime = active ? sessionStartMs(active) : null;
    state.activeSessionId = active?.id || null;
    const activeSnapshot = active ? {
      id: active.id,
      userId: active.userId,
      recordType: active.recordType || "member-summary",
      startedAt: startTime,
      startTime,
      sessionStartTime: startTime,
      sessionDate: localDateKey(new Date(startTime)),
      totalMs: Math.max(0, Number(active.totalMs) || 0),
      dailyTotals: active.dailyTotals || {},
      activeSession: true,
      isInside: true,
      endedAt: null
    } : null;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      users: state.users,
      sessions: state.sessions,
      currentUserId: state.rememberMe ? state.currentUserId : null,
      rememberMe: state.rememberMe,
      deviceOwnerId: state.deviceOwnerId,
      activeSessionId: state.activeSessionId,
      activeSession: activeSnapshot,
      isInside: Boolean(active),
      sessionStartTime: startTime,
      sessionDate: active ? localDateKey(new Date(startTime)) : "",
      location: state.location,
      knownRemoteUserIds: [...state.knownRemoteUserIds],
      knownRemoteSessionIds: [...state.knownRemoteSessionIds],
      deletedUserIds: [...state.deletedUserIds],
      deletedSessionIds: [...state.deletedSessionIds],
      pendingUserDeletes: [...state.pendingUserDeletes],
      pendingSessionDeletes: [...state.pendingSessionDeletes],
      pendingUserWrites: [...state.pendingUserWrites],
      userIdAliases: state.userIdAliases
    }));
  } catch (error) {
    console.warn("Yerel kayıt yapılamadı; Firestore bağlantısı kullanılacak.", error);
  }
}

function mergeRemoteUsers(remoteUsers, { fromCache = false } = {}) {
  const remoteIds = new Set(remoteUsers.map((user) => user.id));
  if (!fromCache) state.knownRemoteUserIds.forEach((id) => {
    if (remoteIds.has(id)) return;
    const local = state.users.find((user) => user.id === id);
    if (!local) return;
    if ((id === state.currentUserId || id === state.deviceOwnerId) && !isNamedTestProfile(local) && DEPARTMENTS.includes(local.department) && normalizedProfileName(local)) {
      state.pendingUserWrites.add(id);
    } else {
      state.deletedUserIds.add(id);
    }
  });
  remoteIds.forEach((id) => state.knownRemoteUserIds.add(id));
  const localProfiles = [...state.users];
  const remoteNameKeys = new Set(remoteUsers.map(normalizedProfileName).filter(Boolean));
  const localCandidates = state.users.filter((user) => state.pendingUserWrites.has(user.id) && !remoteIds.has(user.id) && !remoteNameKeys.has(normalizedProfileName(user)) && !state.deletedUserIds.has(user.id));
  const oldSessionOwners = new Map(state.sessions.map((session) => [session.id, session.userId]));
  canonicalizeProfiles(remoteUsers);
  state.users = state.users.map((remote) => {
    const key = normalizedProfileName(remote);
    const localMatches = localProfiles
      .filter((user) => normalizedProfileName(user) === key)
      .sort((a, b) => Number(b.id === state.currentUserId) - Number(a.id === state.currentUserId) || Number(Boolean(b.pinHash)) - Number(Boolean(a.pinHash)));
    const local = localMatches[0];
    if (local && local.id !== remote.id) {
      state.userIdAliases[local.id] = remote.id;
      state.deletedUserIds.add(local.id);
      state.pendingUserDeletes.add(local.id);
      state.pendingUserWrites.delete(local.id);
      if (state.currentUserId === local.id) state.currentUserId = remote.id;
      if (state.deviceOwnerId === local.id) state.deviceOwnerId = remote.id;
      state.sessions = state.sessions.map((session) => session.userId === local.id ? { ...session, userId: remote.id } : session);
    }
    return {
      ...local,
      ...remote,
      requestedRole: remote.requestedRole || local?.requestedRole || "member",
      captainApproved: typeof remote.captainApproved === "boolean" ? remote.captainApproved : Boolean(local?.captainApproved),
      role: remote.role || (remote.captainApproved ? "captain" : (local?.role || "member")),
      pinHash: remote.pinHash || local?.pinHash || "",
      deviceId: remote.deviceId || local?.deviceId || ""
    };
  });
  state.sessions.filter((session) => oldSessionOwners.has(session.id) && oldSessionOwners.get(session.id) !== session.userId).forEach((session) => reassignSessionOwner(session));
  const remoteCanonicalIds = new Set(state.users.map((user) => user.id));
  const cleanedRemote = state.users
    .filter((user) => !state.deletedUserIds.has(user.id) && !state.pendingUserDeletes.has(user.id))
    .map((user) => { const cleaned = { ...user }; delete cleaned.email; delete cleaned.emailKey; return cleaned; });
  const localOnly = localCandidates.filter((user) => !remoteCanonicalIds.has(user.id) && !state.pendingUserDeletes.has(user.id));
  state.users = [...cleanedRemote, ...localOnly];
  canonicalizeProfiles();
  saveLocal();
  localOnly.filter((user) => state.pendingUserWrites.has(user.id) && !state.pendingUserDeletes.has(user.id)).forEach((user) => saveUser(user));
  remoteUsers.filter((user) => user.email || user.emailKey).filter((user) => !state.deletedUserIds.has(user.id)).forEach((user) => saveUser(user));
}

function sessionUpdatedAtMs(session) {
  const value = session?.updatedAt;
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : 0;
  if (typeof value === "string" && /^\d{10,}$/.test(value.trim())) {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : 0;
  }
  const parsed = safeDateOrNull(value);
  return parsed ? parsed.getTime() : 0;
}
const sessionStartOrZero = (session) => {
  const start = sessionStartMs(session);
  return Number.isFinite(start) ? start : 0;
};
function sessionLastSeenMs(session) {
  return Math.max(sessionUpdatedAtMs(session), sessionStartOrZero(session));
}

function normalizeSessionTimes(session) {
  if (!session || typeof session !== "object") return session;
  const updatedAt = sessionUpdatedAtMs(session);
  if (updatedAt > 0) session.updatedAt = updatedAt; else delete session.updatedAt;

  let startMs = NaN;
  for (const candidate of [session.startedAt, session.startTime, session.sessionStartTime]) {
    if (candidate == null || candidate === "" || candidate === 0) continue;
    const date = safeDateOrNull(candidate);
    if (date) { startMs = date.getTime(); break; }
  }
  if (Number.isFinite(startMs)) {
    session.startedAt = startMs;
    session.startTime = startMs;
  } else {
    delete session.startedAt;
    delete session.startTime;
  }

  if (!session.endedAt) {
    session.endedAt = null;
  } else {
    const endDate = safeDateOrNull(session.endedAt);
    if (endDate) session.endedAt = endDate.getTime();
    else session.endedAt = Number.isFinite(startMs) ? Math.max(startMs, updatedAt || startMs) : (updatedAt || Date.now());
    if (Number.isFinite(startMs) && session.endedAt < startMs) session.endedAt = startMs;
  }

  const open = !session.endedAt && Number.isFinite(startMs);
  session.activeSession = open;
  session.isInside = open;
  session.sessionStartTime = open ? startMs : null;
  if (!session.endedAt) delete session.durationMs;
  if (Number.isFinite(startMs)) session.sessionDate = open ? localDateKey(startMs) : (session.sessionDate || localDateKey(startMs));

  if (isMemberSummary(session)) {
    session.recordType = "member-summary";
    session.totalMs = Math.max(0, Number(session.totalMs) || 0);
    const daily = {};
    if (session.dailyTotals && typeof session.dailyTotals === "object") {
      for (const [dayKey, dayMs] of Object.entries(session.dailyTotals)) {
        const numeric = Number(dayMs);
        if (dayKey && Number.isFinite(numeric) && numeric >= 0) daily[dayKey] = numeric;
      }
    }
    session.dailyTotals = daily;
  }
  return session;
}

function prepareRemoteSession(raw) {
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  const session = { ...raw };
  const wasSummary = isMemberSummary(session);
  if (session.userId) session.userId = canonicalUserId(session.userId);
  if (wasSummary) session.recordType = "member-summary";
  return normalizeSessionTimes(session);
}

function reconcileSession(local, remote) {
  if (!local) return { session: remote, push: false };
  normalizeSessionTimes(local);
  const localStart = sessionStartMs(local);
  const remoteStart = sessionStartMs(remote);
  const localUpdated = sessionUpdatedAtMs(local);
  const remoteUpdated = sessionUpdatedAtMs(remote);
  const localHasStart = Number.isFinite(localStart);
  const remoteHasStart = Number.isFinite(remoteStart);

  let preferLocal;
  if (localHasStart && remoteHasStart) {
    if (localStart !== remoteStart) preferLocal = localStart > remoteStart;
    else if (Boolean(local.endedAt) !== Boolean(remote.endedAt)) preferLocal = Boolean(local.endedAt);
    else preferLocal = localUpdated > remoteUpdated;
  } else if (localHasStart !== remoteHasStart) {
    preferLocal = localHasStart;
  } else {
    preferLocal = localUpdated > remoteUpdated;
  }

  const base = preferLocal ? local : remote;
  const other = preferLocal ? remote : local;
  const result = { ...other, ...base, endedAt: base.endedAt ?? null };
  if ("durationMs" in base) result.durationMs = base.durationMs; else delete result.durationMs;
  const updatedAt = Math.max(localUpdated, remoteUpdated);
  if (updatedAt > 0) result.updatedAt = updatedAt; else delete result.updatedAt;

  if (localHasStart && localStart === remoteStart && isMemberSummary(local) && isMemberSummary(remote)) {
    result.totalMs = Math.max(0, Number(local.totalMs) || 0, Number(remote.totalMs) || 0);
    const daily = { ...(remote.dailyTotals || {}) };
    for (const [day, value] of Object.entries(local.dailyTotals || {})) {
      daily[day] = Math.max(0, Number(daily[day]) || 0, Number(value) || 0);
    }
    result.dailyTotals = daily;
  }
  const shouldPush = preferLocal && state.dirtySessionIds.has(local.id) && sessionFingerprint(result) !== sessionFingerprint(remote);
  return { session: result, push: shouldPush };
}

function applyRemoteSession(rawRemote) {
  const remote = prepareRemoteSession(rawRemote);
  if (!remote || state.deletedSessionIds.has(remote.id) || state.pendingSessionDeletes.has(remote.id)) return null;
  const index = state.sessions.findIndex((item) => item.id === remote.id);
  const { session, push } = reconcileSession(index >= 0 ? state.sessions[index] : null, remote);
  if (index >= 0) state.sessions[index] = session; else state.sessions.unshift(session);
  state.knownRemoteSessionIds.add(remote.id);
  saveLocal();
  if (push && !isZeroDurationSession(session)) void saveSession(session);
  return session;
}

async function refreshOwnSummaryFromServer(user) {
  if (!user?.id || !state.firebaseReady || typeof state.firestore?.getDocFromServer !== "function") return false;
  try {
    const { doc, getDocFromServer } = state.firestore;
    const ids = new Set([memberSessionId(user.id)]);
    Object.keys(state.userIdAliases).forEach((oldId) => {
      if (canonicalUserId(oldId) === user.id) ids.add(memberSessionId(oldId));
    });
    for (const id of ids) {
      if (state.deletedSessionIds.has(id) || state.pendingSessionDeletes.has(id)) continue;
      const snapshot = await withTimeout(getDocFromServer(doc(dbCollection("sessions"), id)), SERVER_READ_TIMEOUT_MS, "server-read-timeout");
      if (snapshot.exists()) applyRemoteSession({ id: snapshot.id, ...snapshot.data() });
    }
    return true;
  } catch (error) {
    console.warn("Sunucudaki oturum kaydı okunamadı; yerel kayıt kullanılacak.", error?.message || error);
    return false;
  }
}

function mergeRemoteSessions(remoteSessions, { fromCache = false } = {}) {
  const localById = new Map(state.sessions.map((session) => [session.id, session]));
  const remoteIds = new Set();
  const seenFingerprints = new Set();
  const sessionsToSync = new Map();
  const merged = [];

  for (const rawRemote of remoteSessions) {
    try {
      if (!rawRemote?.id) continue;
      remoteIds.add(rawRemote.id);
      const remote = prepareRemoteSession(rawRemote);
      if (!remote) continue;
      const fingerprint = sessionFingerprint(remote);
      if (seenFingerprints.has(fingerprint)) {
        state.deletedSessionIds.add(remote.id);
        state.pendingSessionDeletes.add(remote.id);
        continue;
      }
      seenFingerprints.add(fingerprint);
      if (state.deletedSessionIds.has(remote.id) || state.pendingSessionDeletes.has(remote.id)) continue;
      const { session, push } = reconcileSession(localById.get(remote.id) || null, remote);
      merged.push(session);
      if (push) sessionsToSync.set(session.id, session);
    } catch (error) {
      console.warn("Bozuk oturum kaydı atlandı:", rawRemote?.id, error);
    }
  }

  const localOnly = [];
  for (const session of state.sessions) {
    if (remoteIds.has(session.id)) continue;
    if (state.deletedSessionIds.has(session.id) || state.pendingSessionDeletes.has(session.id)) continue;
    if (!state.users.some((user) => user.id === canonicalUserId(session.userId))) continue;
    if (!fromCache && state.knownRemoteSessionIds.has(session.id)) {
      state.knownRemoteSessionIds.delete(session.id);
      continue;
    }
    localOnly.push(session);
    if (state.dirtySessionIds.has(session.id)) sessionsToSync.set(session.id, session);
  }

  state.knownRemoteSessionIds = new Set([...state.knownRemoteSessionIds, ...remoteIds]);
  state.sessions = deduplicateSessions([...merged, ...localOnly]).sort((a, b) => sessionStartOrZero(b) - sessionStartOrZero(a));
  saveLocal();

  sessionsToSync.forEach((session) => {
    if (isZeroDurationSession(session) || state.pendingSessionDeletes.has(session.id) || state.deletedSessionIds.has(session.id)) return;
    try {
      void saveSession(session);
    } catch (error) {
      console.warn("Oturum eşitlemeye alınamadı:", session.id, error);
    }
  });
}

function enqueueWrite(operation) {
  state.writeQueue = state.writeQueue.then(operation).catch((error) => {
    console.warn("Firestore eşitlemesi ertelendi; yerel kayıt korunuyor.", error);
    setSync("offline", "Cihazda kayıtlı");
    return false;
  });
  return state.writeQueue;
}
function setSync(kind, text) {
  const el = $("syncStatus");
  el.className = `cloud-status ${kind || ""}`;
  el.lastElementChild.textContent = text;
}
function toast(message, error = false) {
  const el = $("toast");
  el.textContent = message;
  el.className = `toast show${error ? " error" : ""}`;
  clearTimeout(state.toastHandle);
  state.toastHandle = setTimeout(() => { el.className = "toast"; }, 2800);
}

async function connectFirebase() {
  if (!firebaseConfig.apiKey || !firebaseConfig.projectId || !firebaseConfig.appId) {
    state.firebaseConnecting = false;
    state.usersSnapshotReady = true;
    state.sessionsSnapshotReady = true;
    state.locationReady = true;
    setSync("offline", "Yerel önizleme");
    if (state.qrEntryPending) void processPendingWorkshopQr().catch((error) => console.error("QR session start failed:", error));
    return;
  }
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
      const fromCache = Boolean(snapshot.metadata?.fromCache);
      try {
        mergeRemoteUsers(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })), { fromCache });
        if (!fromCache) setSync("", "Firestore'a bağlı");
      } catch (error) {
        console.error("Firestore user snapshot failed:", error);
      } finally {
        state.usersSnapshotReady = true;
      }
      afterRemoteSnapshot();
    }, (error) => {
      console.error(error);
      state.usersSnapshotReady = true;
      setSync("error", "Firestore erişim hatası");
      void processPendingWorkshopQr().catch((failure) => console.error("QR session start failed:", failure));
    });
    onSnapshot(query(collection(state.db, "teams", TEAM_ID, "sessions"), orderBy("startedAt", "desc")), (snapshot) => {
      const fromCache = Boolean(snapshot.metadata?.fromCache);
      try {
        mergeRemoteSessions(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })), { fromCache });
        if (!fromCache) setSync("", "Firestore'a bağlı");
      } catch (error) {
        console.error("Firestore session snapshot failed:", error);
      } finally {
        state.sessionsSnapshotReady = true;
        state.firebaseConnecting = false;
      }
      afterRemoteSnapshot();
    }, (error) => {
      console.error(error);
      state.sessionsSnapshotReady = true;
      state.firebaseConnecting = false;
      setSync("error", "Firestore erişim hatası");
      void processPendingWorkshopQr().catch((failure) => console.error("QR session start failed:", failure));
    });
    const locationRef = dbSdk.doc(state.db, "teams", TEAM_ID, "settings", "location");
    dbSdk.onSnapshot(locationRef, (snapshot) => {
      try {
        if (snapshot.exists()) {
          const remoteLocation = snapshot.data();
          state.location = isValidWorkshopLocation(remoteLocation) ? remoteLocation : (configuredDefaultWorkshopLocation() || lastKnownWorkshopLocation());
          state.locationReady = true;
          saveLocal();
          render();
        } else {
          state.location = configuredDefaultWorkshopLocation() || lastKnownWorkshopLocation();
          state.locationReady = true;
          if (state.location) saveLocal();
          render();
        }
        if (state.qrEntryPending) void processPendingWorkshopQr().catch((failure) => console.error("QR session start failed:", failure));
      } catch (failure) {
        console.error("Workshop location listener failed:", failure);
        state.locationReady = true;
        void processPendingWorkshopQr().catch((error) => console.error("QR session start failed:", error));
      }
    }, (error) => {
      console.error("Konum ayarı okunamadı", error);
      state.locationReady = true;
      if (state.qrEntryPending) void processPendingWorkshopQr().catch((failure) => console.error("QR session start failed:", failure));
    });
  } catch (error) {
    console.warn("Firebase bağlantısı yok; yerel kayıt kullanılacak.", error);
    state.firebaseReady = false;
    state.firebaseConnecting = false;
    state.usersSnapshotReady = true;
    state.sessionsSnapshotReady = true;
    state.locationReady = true;
    setSync("offline", "Cihazda kayıtlı");
    if (state.qrEntryPending) void processPendingWorkshopQr().catch((error) => console.error("QR session start failed:", error));
  }
}

function reconcileCurrentUser() {
  if (state.currentUserId && !state.users.some((user) => user.id === state.currentUserId) && state.firebaseReady) {
    if (state.users.length) {
      state.currentUserId = null;
      state.activeSessionId = null;
      saveLocal();
    }
  }
  if (state.currentUserId) activeSession();
}
function dbCollection(type) { return state.firestore.collection(state.db, "teams", TEAM_ID, type); }
function saveUser(user) {
  if (!user?.id) return Promise.resolve(false);
  if (!state.firebaseReady) {
    state.pendingUserWrites.add(user.id);
    saveLocal();
    return Promise.resolve(false);
  }
  const name = user.name || cleanDisplayName(user.name);
  const nameKey = user.nameKey || normalizeName(user.name);
  if (!name || !nameKey || !DEPARTMENTS.includes(user.department)) {
    console.warn("Eksik profil Firestore'a yazılmadı:", user.id);
    return Promise.resolve(false);
  }
  const { doc, setDoc, deleteField } = state.firestore;
  const payload = {
    name,
    nameKey,
    email: deleteField(),
    emailKey: deleteField(),
    department: user.department,
    requestedRole: user.requestedRole || "member",
    captainApproved: Boolean(user.captainApproved),
    role: user.captainApproved ? "captain" : (user.role || "member")
  };
  if (user.deviceId) payload.deviceId = user.deviceId;
  if (user.pinHash) payload.pinHash = user.pinHash;
  if (user.createdAt) payload.createdAt = user.createdAt;
  return enqueueWrite(() =>
    setDoc(doc(dbCollection("users"), user.id), payload, { merge: true }).then(() => true)
  ).then((saved) => {
    if (saved) state.pendingUserWrites.delete(user.id);
    saveLocal();
    return saved;
  });
}

function buildSessionPayload(session) {
  normalizeSessionTimes(session);
  const { deleteField, Timestamp } = state.firestore;
  const toTimestamp = (ms) => Timestamp.fromMillis(ms);

  let updatedAt = sessionUpdatedAtMs(session);
  if (!(updatedAt > 0)) updatedAt = Date.now();
  session.updatedAt = updatedAt;

  let startMs = sessionStartMs(session);
  if (!Number.isFinite(startMs)) startMs = updatedAt;
  const endMs = session.endedAt ? Math.max(Number(session.endedAt), startMs) : NaN;
  const isClosed = Number.isFinite(endMs);

  const data = {
    userId: canonicalUserId(session.userId),
    startedAt: toTimestamp(startMs),
    startTime: toTimestamp(startMs),
    updatedAt,
    activeSession: !isClosed,
    isInside: !isClosed,
    sessionStartTime: isClosed ? null : startMs
  };
  if (isClosed) {
    const durationRaw = Number(session.durationMs);
    data.endedAt = toTimestamp(endMs);
    data.durationMs = Number.isFinite(durationRaw) && durationRaw >= 0 ? durationRaw : Math.max(0, endMs - startMs);
  } else {
    data.endedAt = deleteField();
    data.durationMs = deleteField();
  }
  if (isMemberSummary(session)) {
    data.recordType = "member-summary";
    data.totalMs = Math.max(0, Number(session.totalMs) || 0);
    const cleanDailyTotals = {};
    if (session.dailyTotals && typeof session.dailyTotals === "object") {
      for (const [dayKey, dayMs] of Object.entries(session.dailyTotals)) {
        const numeric = Number(dayMs);
        if (dayKey && Number.isFinite(numeric) && numeric >= 0) cleanDailyTotals[dayKey] = numeric;
      }
    }
    data.dailyTotals = cleanDailyTotals;
  }
  return data;
}

function writeSessionDocument(session) {
  const { doc, setDoc } = state.firestore;
  const payload = buildSessionPayload(session);
  return withTimeout(setDoc(doc(dbCollection("sessions"), session.id), payload, { merge: true }), SERVER_WRITE_TIMEOUT_MS, "session-write-timeout");
}

function saveSession(session) {
  if (!session?.id || !session.userId) return Promise.resolve(false);
  state.dirtySessionIds.add(session.id);
  if (!state.firebaseReady) {
    saveLocal();
    return Promise.resolve(false);
  }
  let payload;
  try {
    payload = buildSessionPayload(session);
  } catch (error) {
    console.warn("Oturum kaydı hazırlanamadı; yerel kayıt korunuyor.", session.id, error);
    saveLocal();
    return Promise.resolve(false);
  }
  const { doc, setDoc } = state.firestore;
  return enqueueWrite(() =>
    withTimeout(setDoc(doc(dbCollection("sessions"), session.id), payload, { merge: true }), SERVER_WRITE_TIMEOUT_MS, "session-write-timeout")
      .then(() => { state.dirtySessionIds.delete(session.id); setSync("", "Firestore'a bağlı"); return true; })
      .catch((error) => {
        console.warn("Oturum cihazda kayıtlı; Firestore eşitlemesi yapılamadı.", error);
        state.dirtySessionIds.add(session.id);
        setSync("offline", "Cihazda kayıtlı");
        saveLocal();
        return false;
      })
  );
}

async function flushDirtySessions() {
  if (!state.firebaseReady || !state.dirtySessionIds.size) return;
  for (const id of [...state.dirtySessionIds]) {
    const session = state.sessions.find((item) => item.id === id);
    if (!session || state.deletedSessionIds.has(id) || state.pendingSessionDeletes.has(id) || (isZeroDurationSession(session) && !isMemberSummary(session))) {
      state.dirtySessionIds.delete(id);
      continue;
    }
    await saveSession(session);
  }
}

async function sendHeartbeat() {
  const user = currentUser();
  if (!user || !state.firebaseReady) return false;
  const openSessions = activeSessionsFor(user.id);
  if (!openSessions.length) return false;
  const now = Date.now();
  openSessions.forEach((session) => { session.updatedAt = now; });
  saveLocal();
  const { doc, updateDoc } = state.firestore;
  const results = await Promise.all(openSessions.map((session) => enqueueWrite(() =>
    withTimeout(updateDoc(doc(dbCollection("sessions"), session.id), { updatedAt: now }), SERVER_WRITE_TIMEOUT_MS, "heartbeat-timeout")
      .then(() => true)
      .catch((error) => {
        if (error?.code === "not-found") return writeSessionDocument(session).then(() => true);
        throw error;
      })
  )));
  return results.every(Boolean);
}

function reassignSessionOwner(session) {
  if (!state.firebaseReady || !session?.id || !session.userId) return Promise.resolve(false);
  const { doc, updateDoc } = state.firestore;
  return enqueueWrite(() =>
    updateDoc(doc(dbCollection("sessions"), session.id), { userId: session.userId })
      .then(() => true)
      .catch((error) => {
        if (error?.code === "not-found") return false;
        throw error;
      })
  );
}

function afterRemoteSnapshot() {
  try {
    refreshAfterRemoteSnapshot();
  } catch (error) {
    console.error("Ekran yenilenemedi:", error);
  }
  void processPendingWorkshopQr().catch((failure) => console.error("QR session start failed:", failure));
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
  reconcileCurrentUser();
  render();
}
function saveLocation(location, notify = true) {
  if (!isValidWorkshopLocation(location)) throw new Error("Atölye konumu geçersiz.");
  location = { ...location, latitude: Number(location.latitude), longitude: Number(location.longitude) };
  state.location = location;
  state.locationReady = true;
  saveLocal();
  render();
  if (state.qrEntryPending) void processPendingWorkshopQr().catch((error) => console.error("QR session start failed:", error));
  if (!state.firebaseReady) {
    if (notify) toast("Atölye konumu bu cihazda kaydedildi.");
    return Promise.resolve();
  }
  const { doc, setDoc } = state.firestore;
  return setDoc(doc(state.db, "teams", TEAM_ID, "settings", "location"), location, { merge: true })
    .then(() => { if (notify) toast("Atölye konumu Firestore'a kaydedildi."); })
    .catch((error) => {
      console.error("Konum ayarı kaydedilemedi", error);
      setSync("error", "Konum eşitlenemedi");
      if (notify) toast("Konum bu cihazda kaydedildi; Firestore eşitlemesi başarısız oldu.", true);
    });
}
function resetWorkshopLocation() {
  if (!canManageWorkshopLocation()) { toast("Varsayılan konuma yalnızca yönetici dönebilir.", true); return; }
  const fallback = configuredDefaultWorkshopLocation();
  if (!fallback) { toast("Sabit atölye koordinatı henüz tanımlanmamış.", true); return; }
  void saveLocation(fallback).then(() => toast("Sabit atölye konumu etkinleştirildi."));
}

async function hashPin(pin) {
  if (crypto?.subtle) {
    const bytes = new TextEncoder().encode(`${TEAM_ID}:${pin}`);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  let hash = 2166136261;
  for (const char of `${TEAM_ID}:${pin}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return `local-${(hash >>> 0).toString(16)}`;
}
function switchMode(mode) {
  state.authMode = mode;
  const isRegister = mode === "register";
  $("authTitle").innerHTML = isRegister ? "Takıma hoş geldin<span>.</span>" : "Tekrar hoş geldin<span>.</span>";
  $("authDescription").textContent = isRegister ? "Atölye takibini başlatmak için bilgilerini gir." : "Hesabına devam etmek için adını ve 4 haneli PIN'ini gir.";
  $("nameLabel").hidden = false;
  $("fullName").hidden = false;
  $("nameLabel").textContent = isRegister ? "Ad Soyad" : "Kayıtlı Ad Soyad";
  $("fullName").placeholder = isRegister ? "Örn. Deniz Yılmaz" : "Kayıtta kullandığın ad soyad";
  $("departmentLabel").hidden = !isRegister;
  $("department").hidden = !isRegister;
  if ($("roleLabel")) $("roleLabel").hidden = !isRegister;
  if ($("roleSelect")) {
    $("roleSelect").hidden = !isRegister;
    if (isRegister) $("roleSelect").value = "member";
  }
  $("pinHint").textContent = isRegister ? "PIN'in bu cihazda hatırlanır." : "Kayıtlı adını ve 4 haneli PIN'ini kullan.";
  $("authSubmit").innerHTML = isRegister ? 'Hesap oluştur <span>→</span>' : 'Giriş yap <span>→</span>';
  $("rememberRow").hidden = isRegister;
  $("rememberMe").checked = isRegister ? true : state.rememberMe;
  $("pinRecoveryButton").hidden = isRegister;
  $("pinRecoveryBox").hidden = true;
  $("pinRecoveryMessage").hidden = true;
  $("pinRecoveryMessage").textContent = "";
  document.querySelectorAll(".auth-tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.mode === mode));
  $("formError").textContent = "";
}
function openAuth(mode = "register", canClose = false) {
  switchMode(mode);
  $("modalClose").hidden = !canClose;
  $("authModal").hidden = false;
  setTimeout(() => $(mode === "register" ? "fullName" : "pin").focus(), 50);
}
function closeAuth() { if (currentUser()) $("authModal").hidden = true; }
async function findRemoteUsersByName(nameKey) {
  if (!state.firebaseReady || !nameKey) return [];
  const { collection, getDocs } = state.firestore;
  const result = await getDocs(collection(state.db, "teams", TEAM_ID, "users"));
  const matches = result.docs.map((item) => ({ id: item.id, ...item.data() })).filter((user) => normalizedProfileName(user) === nameKey);
  matches.sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));
  return matches;
}
async function findRemoteUserByName(nameKey) { return (await findRemoteUsersByName(nameKey))[0] || null; }
function profileData(user) {
  return {
    name: user.name,
    nameKey: normalizeName(user.nameKey || user.name),
    deviceId: user.deviceId || "",
    department: user.department,
    requestedRole: user.requestedRole || "member",
    captainApproved: Boolean(user.captainApproved),
    role: user.captainApproved ? "captain" : (user.role || "member"),
    pinHash: user.pinHash || "",
    createdAt: user.createdAt || new Date().toISOString()
  };
}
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

async function startSessionIfFree(user) {
  await refreshOwnSummaryFromServer(user);
  if (state.currentUserId !== user.id) return null;
  const startedAt = Date.now();
  const transition = await transitionMemberSessionAtomically(user, "start", startedAt);
  if (!transition.changed) { render(); return null; }
  const session = transition.session;
  state.activeSessionId = session.id;
  state.outsideLocationSamples = 0;
  state.lastLocationCheckAt = startedAt;
  saveLocal();
  render();
  const saved = await saveSession(session);
  return { session, saved };
}

async function transitionMemberSessionAtomically(user, action, at = Date.now()) {
  if (!user?.id || !state.firebaseReady || typeof state.firestore?.runTransaction !== "function") {
    if (action === "start" && !activeSessionFor(user?.id)) return { changed: true, session: startMemberSession(user, at), localOnly: true };
    if (action === "close") {
      const closed = closeActiveSessionsNow(user, at);
      return { changed: closed.length > 0, session: closed[0] || null, localOnly: true };
    }
    return { changed: false, session: activeSessionFor(user?.id) };
  }
  const { doc, runTransaction } = state.firestore;
  const reference = doc(dbCollection("sessions"), memberSessionId(user.id));
  const committed = await runTransaction(state.db, async (transaction) => {
    const snapshot = await transaction.get(reference);
    const localSummary = state.sessions.find((item) => item.id === memberSessionId(user.id) && isMemberSummary(item));
    const prior = snapshot.exists()
      ? prepareRemoteSession({ id: snapshot.id, ...snapshot.data() })
      : (localSummary ? prepareRemoteSession({ ...localSummary }) : null);
    const priorActive = Boolean(prior && !prior.endedAt && Number.isFinite(sessionStartMs(prior)));
    if (action === "start" && priorActive) return { changed: false, session: prior };
    if (action === "close" && !priorActive) return { changed: false, session: prior };
    let next;
    if (action === "start") {
      next = { ...(prior || {}), id: memberSessionId(user.id), userId: user.id, recordType: "member-summary", totalMs: Math.max(0, Number(prior?.totalMs) || 0), dailyTotals: { ...(prior?.dailyTotals || {}) }, startedAt: at, startTime: at, sessionStartTime: at, sessionDate: localDateKey(at), endedAt: null, activeSession: true, isInside: true, updatedAt: at };
    } else {
      next = { ...prior, totalMs: Math.max(0, Number(prior.totalMs) || 0), dailyTotals: { ...(prior.dailyTotals || {}) } };
      const startedAt = sessionStartMs(prior);
      const endedAt = Math.max(at, startedAt);
      next.totalMs += endedAt - startedAt;
      addElapsedByLocalDay(next.dailyTotals, startedAt, endedAt);
      next.startedAt = startedAt;
      next.startTime = startedAt;
      next.sessionStartTime = null;
      next.endedAt = endedAt;
      next.activeSession = false;
      next.isInside = false;
      next.durationMs = endedAt - startedAt;
      next.updatedAt = endedAt;
    }
    transaction.set(reference, buildSessionPayload(next), { merge: true });
    return { changed: true, session: next };
  });
  if (committed.session) applyRemoteSession(committed.session);
  return committed;
}

async function afterAuthenticatedSessionStart(user) {
  state.qrResultMessage = "";
  saveLocal();
  render();
  if (state.qrEntryPending) {
    await toggleQRSession().catch((error) => console.error("QR session start failed:", error));
    return;
  }
  try {
    await closeLeftoverSessionOnLogin(user);
    if (state.currentUserId !== user.id) return;
    if (activeSessionFor(user.id)) {
      render();
      void sendHeartbeat().catch(() => {});
      return;
    }
    if (state.locationReady && state.location) {
      const allowed = await checkLocation({ silent: false });
      if (allowed && state.currentUserId === user.id) {
        const result = await startSessionIfFree(user);
        if (result) toast(result.saved === false ? "Giriş yapıldı; süre cihazda korundu." : "Atölye oturumun başlatıldı.");
      }
    }
  } catch (error) {
    console.warn("Giriş sonrası oturum işlemi tamamlanamadı:", error);
  }
}

async function tryAutoStartSessionOnVisit({ force = false } = {}) {
  if (state.qrEntryPending || state.autoStartBusy || state.checkBusy) return;
  if (state.firebaseConnecting || (state.firebaseReady && (!state.usersSnapshotReady || !state.sessionsSnapshotReady || !state.locationReady))) return;
  if (!state.locationReady || !state.location) return;
  const user = currentUser();
  if (!user || activeSessionFor(user.id)) return;
  const now = Date.now();
  if (!force && now - state.lastAutoStartAttemptAt < AUTO_START_MIN_INTERVAL_MS) return;
  state.lastAutoStartAttemptAt = now;

  state.autoStartBusy = true;
  try {
    const allowed = await checkLocation({ silent: true });
    if (allowed && state.currentUserId === user.id) {
      const result = await startSessionIfFree(user);
      if (result) toast(result.saved === false ? "Oturumun başlatıldı; süre cihazda korundu." : "Atölye oturumun başlatıldı.");
    }
  } catch (error) {
    console.warn("Otomatik oturum başlatılamadı:", error);
  } finally {
    state.autoStartBusy = false;
  }
}

function useExistingUser(user) {
  const index = state.users.findIndex((item) => item.id === user.id);
  if (index < 0) state.users.push(user); else state.users[index] = user;
  state.currentUserId = user.id;
  state.rememberMe = true;
  $("rememberMe").checked = true;
  state.deviceOwnerId = user.id;
  state.activeSessionId = activeSessionFor(user.id)?.id || null;
  saveLocal();
  toast(`Tekrar hoş geldin, ${user.name.split(" ")[0]}!`);
  $("authModal").hidden = true;
  $("authForm").reset();
  render();
  void afterAuthenticatedSessionStart(user);
}
async function resetPin() {
  const name = cleanDisplayName($("resetName").value);
  const nameKey = normalizeName(name);
  const department = $("resetDepartment").value;
  const newPin = $("resetPin").value.trim();
  $("pinRecoveryMessage").hidden = false;
  if (name.length < 3 || !DEPARTMENTS.includes(department) || !/^\d{4}$/.test(newPin)) {
    $("pinRecoveryMessage").textContent = "Adını, kayıtlı birimini ve yeni 4 haneli PIN'ini doğru gir.";
    return;
  }
  try {
    let user = state.users.find((item) => normalizedProfileName(item) === nameKey && item.department === department);
    if (!user && state.firebaseReady) {
      const remoteUser = await findRemoteUserByName(nameKey);
      if (remoteUser?.department === department) user = remoteUser;
    }
    if (!user) {
      $("pinRecoveryMessage").textContent = !state.firebaseReady
        ? "Bu cihazda bu profil bulunamadı. Başka cihazdaki hesabı bulmak ve PIN'i eşitlemek için internet bağlantısını aç."
        : "Bu ad ve birimle eşleşen kayıt bulunamadı. Bilgilerini kontrol et veya takım yöneticine ulaş.";
      return;
    }
    user.pinHash = await hashPin(newPin);
    const index = state.users.findIndex((item) => item.id === user.id);
    if (index < 0) state.users.push(user); else state.users[index] = user;
    if (!state.deviceOwnerId) state.deviceOwnerId = user.id;
    saveLocal();
    const savedToCloud = await saveUser(user);
    $("pinRecoveryMessage").textContent = savedToCloud === false
      ? "PIN bu cihazda güncellendi. Farklı cihazlarda da kullanabilmek için internet bağlantısı gerekir; bağlantı geldiğinde tekrar dene."
      : "PIN güncellendi. Giriş ekranında kayıtlı adın ve yeni PIN'inle devam edebilirsin.";
    $("resetPin").value = "";
    $("fullName").value = user.name;
  } catch (error) {
    console.warn("PIN güncellenemedi.", error);
    $("pinRecoveryMessage").textContent = "PIN güncellenemedi. Bağlantını kontrol et ve tekrar dene.";
  }
}
async function handleAuth(event) {
  event.preventDefault();
  const pin = $("pin").value.trim();
  const errorEl = $("formError");
  errorEl.textContent = "";
  if (!/^\d{4}$/.test(pin)) {
    errorEl.textContent = "PIN 4 rakamdan oluşmalı.";
    return;
  }
  const button = $("authSubmit");
  button.disabled = true;
  let authenticatedUser = null;
  try {
    const pinHash = await hashPin(pin);
    if (state.authMode === "register") {
      const name = cleanDisplayName($("fullName").value);
      const nameKey = normalizeName(name);
      const department = $("department").value;
      const requestedRole = $("roleSelect")?.value === "captain" ? "captain" : "member";
      if (name.length < 3) { errorEl.textContent = "Lütfen adını ve soyadını yaz."; return; }
      if (!DEPARTMENTS.includes(department)) { errorEl.textContent = "Lütfen geçerli bir birim seç."; return; }
      if (!state.firebaseReady) { errorEl.textContent = "Yeni hesap Firestore'a kaydedilemedi. İnternet bağlantısını kontrol edip yeniden dene."; return; }
      const duplicate = state.users.find((user) => normalizedProfileName(user) === nameKey);
      if (duplicate) {
        if (duplicate.pinHash && duplicate.pinHash === pinHash) { useExistingUser(duplicate); return; }
        errorEl.textContent = "Bu isim zaten kayıtlı. İkinci hesap açamazsın; giriş yap veya PIN'ini yenile.";
        switchMode("login");
        $("fullName").value = duplicate.name;
        return;
      }
      const remoteNameMatches = await findRemoteUsersByName(nameKey);
      if (remoteNameMatches.length) {
        const remoteNameMatch = remoteNameMatches.find((user) => user.pinHash === pinHash) || remoteNameMatches[0];
        if (remoteNameMatch.pinHash && remoteNameMatch.pinHash === pinHash) { useExistingUser(remoteNameMatch); return; }
        errorEl.textContent = "Bu ad zaten kayıtlı. İkinci hesap açamazsın; giriş yap veya PIN'ini yenile.";
        switchMode("login");
        $("fullName").value = remoteNameMatch.name;
        return;
      }
      const user = {
        id: stableUserDocumentId(nameKey),
        name,
        nameKey,
        deviceId: state.deviceId,
        department,
        requestedRole,
        captainApproved: false,
        role: "member",
        pinHash,
        createdAt: new Date().toISOString()
      };
      const creation = await createUserIfAbsent(user);
      if (!creation.created) {
        const existing = creation.user;
        if (existing.pinHash && existing.pinHash === pinHash) { useExistingUser(existing); return; }
        errorEl.textContent = "Bu ad için hesap zaten oluşturuldu. Yeni belge açılmadı; Giriş yap veya PIN'imi Unuttum seçeneğini kullan.";
        switchMode("login");
        $("fullName").value = existing.name || name;
        return;
      }
      state.users.push(user);
      state.currentUserId = user.id;
      state.rememberMe = true;
      $("rememberMe").checked = true;
      state.deviceOwnerId = user.id;
      state.activeSessionId = null;
      saveLocal();
      toast(requestedRole === "captain"
        ? `Hoş geldin, ${name.split(" ")[0]}! Kaptan talebin kurucu onayına iletildi.`
        : `Hoş geldin, ${name.split(" ")[0]}!`);
      authenticatedUser = user;
    } else {
      const loginKey = normalizeName($("fullName").value);
      let account = state.users.find((item) => normalizedProfileName(item) === loginKey) || null;
      if (state.firebaseReady && (!account || account.pinHash !== pinHash)) {
        const remoteAccounts = await findRemoteUsersByName(loginKey);
        const matchingPin = remoteAccounts.find((item) => item.pinHash && item.pinHash === pinHash);
        if (matchingPin) account = matchingPin;
        else if (!account) account = remoteAccounts[0] || null;
      }
      if (!account) {
        errorEl.textContent = !state.firebaseReady
          ? "Bu cihazda bu adla kayıt bulunamadı. İnternet bağlantısını açıp tekrar dene."
          : "Bu adla kayıt bulunamadı. Adını kontrol et veya Yeni kayıt sekmesini kullan.";
        return;
      }
      if (!account.pinHash) {
        errorEl.textContent = "Bu hesabın PIN'i henüz ayarlanmamış. PIN'imi Unuttum seçeneğiyle yeni PIN belirle.";
        return;
      }
      if (account.pinHash !== pinHash) {
        errorEl.textContent = "PIN hatalı. PIN'ini kontrol et veya PIN'imi Unuttum seçeneğini kullan.";
        return;
      }
      const user = account;
      if (!state.users.some((item) => item.id === user.id)) state.users.push(user);
      state.rememberMe = $("rememberMe").checked;
      state.currentUserId = user.id;
      state.deviceOwnerId = user.id;
      state.activeSessionId = activeSessionFor(user.id)?.id || null;
      saveLocal();
      toast(`Tekrar hoş geldin, ${user.name.split(" ")[0]}!`);
      authenticatedUser = user;
    }
    $("authModal").hidden = true;
    $("authForm").reset();
    render();
    if (authenticatedUser) void afterAuthenticatedSessionStart(authenticatedUser);
  } catch (error) {
    console.error(error);
    errorEl.textContent = state.authMode === "register"
      ? "Kayıt Firestore'a yazılamadı. İnternet bağlantısını kontrol et; hesap oluşturulmadı, yeniden deneyebilirsin."
      : "Giriş doğrulanamadı. Bağlantını kontrol edip yeniden dene.";
  } finally {
    button.disabled = false;
  }
}

function distanceMeters(lat1, lon1, lat2, lon2) {
  const rad = (n) => n * Math.PI / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
function setWorkshopLocation() {
  const user = currentUser();
  if (!canUpdateWorkshopLocation(user)) { toast("Atölye konumunu yalnızca yetkili veya onaylı kaptan güncelleyebilir.", true); return; }
  if (!navigator.geolocation) { toast("Bu tarayıcı konum bilgisini desteklemiyor.", true); return; }
  const button = $("setLocationButton");
  button.disabled = true;
  button.textContent = "Konum alınıyor…";
  navigator.geolocation.getCurrentPosition((position) => {
    if (state.currentUserId !== user.id || !canUpdateWorkshopLocation(user)) { button.disabled = false; render(); return; }
    if (!Number.isFinite(position.coords.accuracy) || position.coords.accuracy > MAX_WORKSHOP_FIX_ACCURACY_METRES) {
      button.disabled = false;
      render();
      toast(`GPS sapması ${Math.round(position.coords.accuracy || 0)} m. Konum kaydedilmedi; daha iyi GPS sinyali bekle.`, true);
      return;
    }
    saveLocation({
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracy: Math.round(position.coords.accuracy),
      updatedAt: new Date().toISOString()
    });
    button.disabled = false;
  }, (error) => {
    button.disabled = false;
    button.textContent = "Şu Anki Konumumu Atölye Olarak Ayarla";
    const message = error.code === error.PERMISSION_DENIED ? "Konum izni verilmedi. Tarayıcı ayarlarından konum iznini aç." : "GPS konumu alınamadı. HTTPS bağlantısı ve cihaz konumunu kontrol et.";
    toast(message, true);
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
}

async function checkLocation({ silent = false } = {}) {
  if (!KONUM_KONTROLU_AKTIF) return true;
  if (!state.locationReady) {
    if (!silent) toast("Atölye konum ayarları yükleniyor. Yükleme tamamlanınca tekrar dene.", true);
    return false;
  }

  if (!isValidWorkshopLocation(state.location)) {
    state.location = configuredDefaultWorkshopLocation();
    if (state.location) saveLocal();
  }
  const latitude = Number(state.location?.latitude);
  const longitude = Number(state.location?.longitude);
  if (!isValidWorkshopLocation(state.location)) {
    if (!silent) toast("Atölye konumu ayarlı değil. Yönetici atölye GPS konumunu kaydetmeden giriş yapılamaz.", true);
    return false;
  }

  try {
    const position = await getDevicePosition();
    const userLatitude = Number(position?.coords?.latitude);
    const userLongitude = Number(position?.coords?.longitude);
    const accuracy = Number(position?.coords?.accuracy);
    if (!Number.isFinite(userLatitude) || !Number.isFinite(userLongitude) || !Number.isFinite(accuracy) || accuracy > MAX_WORKSHOP_FIX_ACCURACY_METRES) {
      throw new Error("Cihaz geçerli bir konum bilgisi döndürmedi.");
    }

    const distance = distanceMeters(userLatitude, userLongitude, latitude, longitude);
    if (!Number.isFinite(distance) || distance > MAX_MESAFE_METRE) {
      if (!silent) toast(`Atölye sınırının dışındasın (${Math.round(distance)} m). Giriş engellendi.`, true);
      return false;
    }

    state.lastLocationCheckAt = Date.now();
    state.outsideLocationSamples = 0;
    return true;
  } catch (error) {
    if (!silent) toast(`${error?.message || "Konum alınamadı."} Konum doğrulanmadan giriş yapılamaz.`, true);
    return false;
  }
}

function getDevicePosition() {
  return new Promise((resolve, reject) => {
    try {
      if (!navigator.geolocation) { reject(new Error("Bu cihaz konum bilgisini desteklemiyor.")); return; }
      navigator.geolocation.getCurrentPosition(
        resolve,
        (error) => reject(new Error(error?.code === 1 ? "Konum izni verilmedi. Tarayıcı ayarlarından izin verebilirsin." : "GPS konumu alınamadı. Konum servisini kontrol et.")),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    } catch (error) {
      reject(error);
    }
  });
}

function workshopDistance(position) {
  if (!state.location || !Number.isFinite(Number(state.location.latitude)) || !Number.isFinite(Number(state.location.longitude))) return Infinity;
  return distanceMeters(position.coords.latitude, position.coords.longitude, Number(state.location.latitude), Number(state.location.longitude));
}
function addElapsedByLocalDay(dailyTotals, startedAt, endedAt) {
  let cursor = startedAt;
  while (cursor < endedAt) {
    const date = new Date(cursor);
    const nextDay = new Date(date);
    nextDay.setHours(24, 0, 0, 0);
    const segmentEnd = Math.min(endedAt, nextDay.getTime());
    const key = localDateKey(date);
    dailyTotals[key] = Math.max(0, Number(dailyTotals[key]) || 0) + Math.max(0, segmentEnd - cursor);
    cursor = segmentEnd;
  }
}

async function toggleQRSession() {
  if (!state.qrEntryPending || state.qrEntryBusy) return false;
  if (state.checkBusy) {
    if (!state.qrRetryHandle) {
      state.qrRetryHandle = setTimeout(() => {
        state.qrRetryHandle = null;
        void toggleQRSession().catch((error) => console.error("QR oturum yeniden denemesi başarısız:", error));
      }, 150);
    }
    return false;
  }
  if (state.firebaseConnecting || (state.firebaseReady && (!state.usersSnapshotReady || !state.sessionsSnapshotReady || !state.locationReady))) return false;
  if (!currentUser()) return false;

  state.qrActionCompleted = false;
  state.qrEntryBusy = true;
  state.checkBusy = true;

  try {
    const user = currentUser();
    await refreshOwnSummaryFromServer(user);
    if (currentUser()?.id !== user.id) return false;
    const existing = activeSessionFor(user.id);
    if (existing) {
      const transition = await transitionMemberSessionAtomically(user, "close", Date.now());
      const closedSessions = transition.changed && transition.session ? [transition.session] : [];
      if (!closedSessions.length) { toast("Bu oturum başka bir cihazda zaten kapatıldı. Durum eşitlendi."); return false; }
      state.qrResultMessage = "Çıkış yapıldı, süre kaydedildi.";
      state.qrActionCompleted = true;
      saveLocal();
      render();
      await syncClosedSessions(closedSessions, QR_CLOSE_MESSAGE);
      return true;
    }

    const allowed = await checkLocation();
    if (!allowed) return false;

    const startedAt = Date.now();
    const transition = await transitionMemberSessionAtomically(user, "start", startedAt);
    if (!transition.changed || !transition.session) { toast("Bu hesap için başka cihazda açık bir oturum var."); return false; }
    const session = transition.session;
    state.activeSessionId = session.id;
    state.qrResultMessage = "Giriş yapıldı, süre başladı.";
    state.qrActionCompleted = true;
    state.outsideLocationSamples = 0;
    state.lastLocationCheckAt = startedAt;
    saveLocal();
    render();

    const saved = await saveSession(session);
    toast(saved === false ? "Giriş yapıldı; süre cihazda korundu ancak Firestore eşitlemesi başarısız oldu." : state.qrResultMessage, saved === false);
    return true;
  } catch (error) {
    console.error("QR oturum işlemi başarısız:", error);
    toast(error?.message || "Oturum işlemi tamamlanamadı. Yeniden deneyebilirsin.", true);
    return false;
  } finally {
    state.checkBusy = false;
    state.qrEntryPending = !state.qrActionCompleted;
    state.qrEntryBusy = false;
    state.qrPositionPromise = null;
    if (state.qrActionCompleted) setQrSessionMarker("done");
    try {
      const cleanUrl = new URL(window.location.href);
      const acceptedQrKeys = new Set(["workshopqr", "qr", "code", "atolye"]);
      for (const key of [...cleanUrl.searchParams.keys()]) {
        if (acceptedQrKeys.has(key.toLowerCase())) cleanUrl.searchParams.delete(key);
      }
      window.history.replaceState({}, "", cleanUrl);
    } catch (error) {
      console.warn("QR adresi temizlenemedi:", error);
    }
    render();
  }
}

function processPendingWorkshopQr() { return toggleQRSession(); }
function qrSessionMarkerKey() { return "hicazQrSession:" + window.location.origin + window.location.pathname; }
function setQrSessionMarker(value) {
  try { sessionStorage.setItem(qrSessionMarkerKey(), value); }
  catch (error) { console.warn("QR tek-sefer durumu kaydedilemedi:", error); }
}
async function closeLeftoverSessionOnLogin(user) {
  if (!user || state.qrEntryPending) return [];
  await refreshOwnSummaryFromServer(user);
  if (state.currentUserId !== user.id) return [];
  const now = Date.now();
  const leftovers = activeSessionsFor(user.id).filter((session) => now - sessionLastSeenMs(session) > SESSION_STALE_MS);
  if (!leftovers.length) return [];
  const closedSessions = closeSessionsNow(leftovers, now);
  if (!closedSessions.length) return [];
  saveLocal();
  render();
  void syncClosedSessions(closedSessions, "Önceki açık oturum kapatıldı ve süre kaydedildi.").catch((error) => console.error("Eski oturum eşitlenemedi:", error));
  return closedSessions;
}
const QR_CLOSE_MESSAGE = "QR tekrar okutuldu; atölye oturumu kapatıldı ve süre kaydedildi.";

function startMemberSession(user, startedAt = Date.now()) {
  if (!user?.id) throw new Error("Oturum başlatmak için kullanıcı profili gerekli.");
  const actualStart = Number.isFinite(Number(startedAt)) ? Number(startedAt) : Date.now();
  closeActiveSessionsNow(user, actualStart).forEach((stale) => { void saveSession(stale); });

  const sessionId = memberSessionId(user.id);
  state.deletedSessionIds.delete(sessionId);
  state.pendingSessionDeletes.delete(sessionId);
  let session = state.sessions.find((item) => item.id === sessionId)
    || state.sessions.find((item) => canonicalUserId(item.userId) === user.id && isMemberSummary(item));
  if (!session) {
    session = {
      id: sessionId,
      userId: user.id,
      recordType: "member-summary",
      totalMs: 0,
      dailyTotals: {}
    };
    state.sessions.unshift(session);
  }

  Object.assign(session, {
    userId: user.id,
    recordType: "member-summary",
    totalMs: Math.max(0, Number(session.totalMs) || 0),
    dailyTotals: { ...(session.dailyTotals || {}) },
    startedAt: actualStart,
    startTime: actualStart,
    sessionStartTime: actualStart,
    sessionDate: localDateKey(new Date(actualStart)),
    endedAt: null,
    activeSession: true,
    isInside: true,
    updatedAt: actualStart
  });
  delete session.durationMs;

  state.activeSessionId = session.id;
  return session;
}

function closeSessionsNow(sessions, endedAt = Date.now()) {
  const closeTime = Number.isFinite(Number(endedAt)) ? Number(endedAt) : Date.now();

  sessions.forEach((session) => {
    const startedAt = sessionStartMs(session);
    if (!Number.isFinite(startedAt) || session.endedAt) return;
    const finalEndedAt = Math.max(closeTime, startedAt);
    const elapsedMs = Math.max(0, finalEndedAt - startedAt);
    if (isMemberSummary(session)) {
      session.totalMs = Math.max(0, Number(session.totalMs) || 0) + elapsedMs;
      session.dailyTotals = { ...(session.dailyTotals || {}) };
      addElapsedByLocalDay(session.dailyTotals, startedAt, finalEndedAt);
    }
    session.durationMs = elapsedMs;
    session.endedAt = finalEndedAt;
    session.sessionStartTime = null;
    session.activeSession = false;
    session.isInside = false;
    session.updatedAt = Date.now();
  });

  if (sessions.length) {
    state.activeSessionId = null;
    state.outsideLocationSamples = 0;
  }
  return sessions.filter((session) => Boolean(session.endedAt));
}

function closeActiveSessionsNow(user, endedAt = Date.now()) {
  return closeSessionsNow(user ? activeSessionsFor(user.id) : [], endedAt);
}

async function syncClosedSessions(closedSessions, reason) {
  const results = await Promise.all(closedSessions.map((session) => saveSession(session)));
  const failed = results.some((result) => result !== true);
  toast(failed ? "Oturum kapandı; süre cihazda korundu ve Firestore eşitlemesi denenecek." : reason, failed);
  return !failed;
}
async function closeSessionAfterLeavingWorkshop(reason = "Atölye sınırının dışında olduğun doğrulandı; oturum süren kaydedildi.") {
  const user = currentUser();
  if (!user || state.checkBusy) return false;
  let closedSessions = [];
  try {
    const transition = await transitionMemberSessionAtomically(user, "close", Date.now());
    if (transition.changed && transition.session) closedSessions = [transition.session];
  } catch (error) {
    console.warn("Oturum atomik kapatılamadı; yerel yedek akış kullanılıyor.", error);
    closedSessions = closeActiveSessionsNow(user);
  }
  if (!closedSessions.length) return false;
  saveLocal();
  render();
  try {
    return await syncClosedSessions(closedSessions, reason);
  } catch (error) {
    console.error("Oturum kapatma eşitlemesi başarısız:", error);
    toast("Oturum kapandı; süre cihazda korundu ve Firestore eşitlemesi denenecek.", true);
    return false;
  }
}

async function checkActiveWorkshopLocation() {
  if (!KONUM_KONTROLU_AKTIF || !state.locationReady || state.locationCheckBusy || !currentUser() || !activeSession()) return;
  state.locationCheckBusy = true;
  try {
    if (!isValidWorkshopLocation(state.location)) {
      state.location = configuredDefaultWorkshopLocation();
      if (state.location) saveLocal();
      if (!state.location) return;
    }
    const position = await getDevicePosition();
    const accuracy = Number(position?.coords?.accuracy);
    const distance = workshopDistance(position);
    state.lastLocationCheckAt = Date.now();
    if (!Number.isFinite(accuracy) || accuracy > MAX_WORKSHOP_FIX_ACCURACY_METRES || !Number.isFinite(distance) || distance > MAX_MESAFE_METRE) {
      state.outsideLocationSamples = (state.outsideLocationSamples || 0) + 1;
      if (state.outsideLocationSamples === 2) toast("Konum doğrulaması tutarsız. GPS'i açık tut ve bir sonraki kontrolü bekle.", true);
      if (state.outsideLocationSamples >= 3) {
        const leave = confirm("Üç ardışık konum kontrolü atölye içinde olduğunuzu doğrulayamadı. Oturumu kapatıp süreyi kaydetmek ister misiniz?");
        if (leave) await closeSessionAfterLeavingWorkshop("Konum doğrulanamadığı için oturum kapatıldı ve süre kaydedildi.");
        else state.outsideLocationSamples = 0;
      }
      return;
    }

    state.outsideLocationSamples = 0;
  } catch (error) {
    state.outsideLocationSamples = (state.outsideLocationSamples || 0) + 1;
    if (state.outsideLocationSamples === 2) toast("GPS okunamıyor. Konum servislerini açıp atölye içinde kal.", true);
    if (state.outsideLocationSamples >= 3) {
      const leave = confirm("Üç ardışık GPS okuması alınamadı. Oturumu kapatıp süreyi kaydetmek ister misiniz?");
      if (leave) await closeSessionAfterLeavingWorkshop("GPS doğrulanamadığı için oturum kapatıldı ve süre kaydedildi.");
      else state.outsideLocationSamples = 0;
    }
    if (Date.now() - state.lastLocationErrorAt > 60000) {
      state.lastLocationErrorAt = Date.now();
      console.warn("Arka plan konum kontrolü geçici olarak alınamadı:", error?.message || error);
    }
  } finally {
    state.locationCheckBusy = false;
  }
}

async function signOut() {
  const user = currentUser();
  let closedSessions = [];
  try {
    const transition = user ? await transitionMemberSessionAtomically(user, "close", Date.now()) : null;
    if (transition?.changed && transition.session) closedSessions = [transition.session];
  } catch (error) {
    console.warn("Çıkış sırasında atomik oturum kapatılamadı; yerel yedek akış kullanılıyor.", error);
    closedSessions = closeActiveSessionsNow(user);
  }
  state.currentUserId = null;
  state.activeSessionId = null;
  state.qrResultMessage = "";
  state.qrEntryPending = false;
  try { sessionStorage.removeItem(qrSessionMarkerKey()); } catch {}
  saveLocal();
  render();
  openAuth(state.users.length ? "login" : "register");
  if (closedSessions.length) {
    void syncClosedSessions(closedSessions, "Hesaptan çıkış yapıldı; atölye oturumu kapatıldı ve süre kaydedildi.")
      .catch((error) => console.error("Çıkış oturumu eşitlenemedi:", error));
  } else {
    toast("Hesaptan çıkış yapıldı.");
  }
}

function renderActive() {
  const entries = uniqueUsers()
    .filter((user) => state.departmentFilter === "Tümü" || user.department === state.departmentFilter)
    .map((user) => ({ user, session: activeSessionFor(user.id) }))
    .filter((entry) => entry.session)
    .sort((a, b) => sessionStartOrZero(a.session) - sessionStartOrZero(b.session));
  $("activeCount").textContent = String(entries.length);
  $("activeCountLabel").textContent = `${entries.length} KİŞİ`;
  if (!entries.length) {
    const message = state.departmentFilter === "Tümü" ? "Şimdilik atölyede kimse yok" : `${state.departmentFilter} biriminden şu an atölyede kimse yok`;
    $("activeList").innerHTML = `<div class="empty-state"><span class="empty-icon">⌁</span><strong>${esc(message)}</strong><p>İlk giriş yapan sen olabilirsin.</p></div>`;
    return;
  }
  $("activeList").innerHTML = entries.map(({ user, session }) => {
    return `<div class="member-row"><div class="member-identity"><span class="member-avatar">${esc(initials(user.name))}</span><span><span class="member-name">${esc(user.name)}</span><span class="member-dept">${esc(user.department)}</span></span></div><span class="entry-time">Giriş ${formatTime(session.startedAt)}</span><span class="elapsed-pill">${clockDuration(sessionClockMs(session))}</span></div>`;
  }).join("");
}

function renderRanking(now) {
  if (!canViewRanking()) {
    if ($("rankingList")) $("rankingList").innerHTML = "";
    return;
  }
  const filteredUsers = uniqueUsers().filter((user) => state.departmentFilter === "Tümü" || user.department === state.departmentFilter);
  const totals = filteredUsers
    .map((user) => ({ user, total: totalMs(user.id, now) }))
    .filter(({ total }) => total > 0)
    .sort((a, b) => b.total - a.total || a.user.name.localeCompare(b.user.name, "tr"));
  $("rankingDescription").textContent = state.departmentFilter === "Tümü" ? "Toplam atölye süresine göre" : `${state.departmentFilter} birimi · toplam atölye süresi`;
  if (!totals.length) {
    $("rankingList").innerHTML = `<div class="empty-state"><span class="empty-icon">✳</span><strong>${filteredUsers.length ? "Henüz çalışma süresi yok" : state.departmentFilter === "Tümü" ? "Henüz takım üyesi yok" : `${esc(state.departmentFilter)} biriminde üye yok`}</strong><p>Çalışma süresi oluştuğunda üyeler burada sıralanır.</p></div>`;
    return;
  }
  $("rankingList").innerHTML = totals.map(({ user, total }, index) => `<div class="rank-row"><span class="rank-position">${index + 1}</span><div class="member-identity"><span class="member-avatar">${esc(initials(user.name))}</span><span><span class="member-name">${esc(user.name)}</span><span class="member-dept">${esc(user.department)}</span></span></div><span class="rank-value">${prettyDuration(total)}</span></div>`).join("");
}

function renderDepartmentRanking() {
  const el = $("departmentRankingList");
  if (!el) return;
  el.hidden = true;
  el.innerHTML = "";
}

function renderDepartmentSummary() {
  const el = $("departmentSummary");
  if (!el) return;
  el.hidden = true;
  el.innerHTML = "";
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

let nurayStartupCleanupStarted = false;
async function cleanupNurayRecordsOnStartup() {
  if (nurayStartupCleanupStarted || !state.firebaseReady || !state.db) return;
  nurayStartupCleanupStarted = true;
  const normalizeCleanupName = (value) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ı/g, "i").toLocaleLowerCase("tr-TR").replace(/\s+/g, " ").trim();
  const protectedNames = new Set(["esma melike dolmus", "omer alp odabas"]);
  try {
    const { collection, doc, deleteDoc, getDocsFromServer } = state.firestore;
    const usersRef = collection(state.db, "teams", TEAM_ID, "users");
    const sessionsRef = collection(state.db, "teams", TEAM_ID, "sessions");
    const [remoteUsers, remoteSessions] = await Promise.all([
      getDocsFromServer(usersRef),
      getDocsFromServer(sessionsRef)
    ]);
    const targets = remoteUsers.docs.filter((item) => {
      const name = normalizeCleanupName(item.data().name);
      return name === "nuray" && !protectedNames.has(name);
    });
    if (!targets.length) return;
    const targetIds = new Set(targets.map((item) => item.id));
    const relatedSessions = remoteSessions.docs.filter((item) => {
      const session = item.data();
      return targetIds.has(session.userId) || targetIds.has(session.profileId);
    });
    for (const session of relatedSessions) await deleteDoc(doc(state.db, "teams", TEAM_ID, "sessions", session.id));
    for (const target of targets) await deleteDoc(doc(usersRef, target.id));
    state.users = state.users.filter((user) => !targetIds.has(user.id));
    if (Array.isArray(state.managerUsers)) state.managerUsers = state.managerUsers.filter((user) => !targetIds.has(user.id));
    state.sessions = state.sessions.filter((session) => !targetIds.has(session.userId) && !targetIds.has(session.profileId));
    for (const id of targetIds) {
      state.pendingUserWrites?.delete(id);
      state.knownRemoteUserIds?.delete(id);
    }
    saveLocal();
    if (typeof refreshManagerUsers === "function") await refreshManagerUsers(true);
    render();
  } catch (error) {
    console.error("Nuray hesaplarının açılış temizliği başarısız:", error);
  }
}

const nurayCleanupWait = window.setInterval(() => {
  if (!state.firebaseReady || !state.db) return;
  window.clearInterval(nurayCleanupWait);
  void cleanupNurayRecordsOnStartup();
}, 500);

function renderManagerPanel(now = Date.now()) {
  const panel = $("managerPanel");
  if (!panel) return;
  const authorized = canManageWorkshopLocation();
  panel.hidden = !authorized;
  if (!authorized) return;
  const list = $("managerUserList");
  if (!state.firebaseReady && !state.users.length) {
    list.innerHTML = '<div class="manager-empty">Yönetim işlemleri için Firestore bağlantısı bekleniyor.</div>';
    return;
  }
  if (state.managerRefreshPromise && !state.managerUsers.length) {
    list.innerHTML = '<div class="manager-empty">Üyeler Firestore’dan yükleniyor…</div>';
    return;
  }
  if (state.managerRefreshError && now - state.managerLastRefresh < 15000 && !state.managerUsers.length) {
    list.innerHTML = `<div class="manager-empty">${esc(state.managerRefreshError)} <button class="manager-action manager-close-action" type="button" data-manager-action="refresh">Yenile</button></div>`;
    return;
  }
  if (now - state.managerLastRefresh >= 15000 && state.firebaseReady) void refreshManagerUsers();
  const combinedSource = [...(state.managerUsers || []), ...(state.users || [])];
  const members = uniqueUsers(combinedSource).sort((a, b) => String(a.name || a.nameKey || "").localeCompare(String(b.name || b.nameKey || ""), "tr-TR"));
  if (!members.length) {
    list.innerHTML = '<div class="manager-empty">Kayıtlı üye bulunamadı.</div>';
    return;
  }
  list.innerHTML = members.map((user) => {
    const isFounder = canManageWorkshopLocation(user);
    const captain = isApprovedCaptain(user);
    const wantsCaptain = user.requestedRole === "captain";
    const active = activeSessionFor(user.id);
    const displayName = user.name || user.nameKey || "İsimsiz kayıt";
    const roleBadge = isFounder ? "Kurucu" : (captain ? "Onaylı Kaptan" : (wantsCaptain ? "Kaptan Talebi Bekliyor" : "Üye"));
    const captainButton = isFounder
      ? ""
      : captain
        ? `<button class="manager-action manager-close-action" type="button" data-manager-action="revoke-captain" data-user-id="${esc(user.id)}">Kaptanlığı Al</button>`
        : `<button class="manager-action manager-close-action" type="button" data-manager-action="approve-captain" data-user-id="${esc(user.id)}">Kaptan Onayla</button>`;
    const closeButton = active
      ? `<button class="manager-action manager-close-action" type="button" data-manager-action="close" data-user-id="${esc(user.id)}">Oturumu Sonlandır</button>`
      : '<span class="manager-inactive-label">Açık oturum yok</span>';
    const resetButton = `<button class="manager-action manager-close-action" type="button" data-manager-action="reset-time" data-user-id="${esc(user.id)}">Süreyi Sıfırla</button>`;
    const deleteButton = isFounder
      ? '<button class="manager-action manager-delete-action" type="button" disabled title="Kurucu hesabı silinemez">Kurucu hesabı korunuyor</button>'
      : `<button class="manager-action manager-delete-action" type="button" data-manager-action="delete" data-user-id="${esc(user.id)}">Kaydı Sil</button>`;
    return `<article class="manager-user-row"><div class="manager-user-identity"><span class="manager-avatar">${esc(initials(displayName))}</span><div><strong>${esc(displayName)}</strong><span>${esc(user.department || "Birim belirtilmemiş")} · ${esc(roleBadge)} · Toplam ${esc(prettyDuration(totalMs(user.id, now)))}</span><small>${active ? `Atölyeye giriş: ${esc(formatTime(active.startedAt))} · ${esc(clockDuration(sessionClockMs(active, now)))}` : "Şu anda aktif oturum yok"}</small></div></div><div class="manager-user-actions">${captainButton}${closeButton}${resetButton}${deleteButton}</div></article>`;
  }).join("");
}

async function setCaptainApproval(userId, approved) {
  if (!canManageWorkshopLocation()) { toast("Bu işlem yalnızca kurucu tarafından yapılabilir.", true); return; }
  const target = state.managerUsers?.find((item) => item.id === userId) || state.users.find((item) => item.id === userId);
  if (!target) { toast("Üye kaydı bulunamadı.", true); return; }
  if (canManageWorkshopLocation(target)) { toast("Kurucu hesabı zaten tam yetkili.", true); return; }
  const updated = {
    ...target,
    captainApproved: Boolean(approved),
    role: approved ? "captain" : "member",
    requestedRole: approved ? "captain" : (target.requestedRole === "captain" ? "member" : (target.requestedRole || "member"))
  };
  const localIdx = state.users.findIndex((item) => item.id === userId);
  if (localIdx >= 0) state.users[localIdx] = { ...state.users[localIdx], ...updated };
  const mgrIdx = state.managerUsers.findIndex((item) => item.id === userId);
  if (mgrIdx >= 0) state.managerUsers[mgrIdx] = { ...state.managerUsers[mgrIdx], ...updated };
  saveLocal();
  await saveUser(updated);
  render();
  toast(approved ? `${updated.name} kaptan olarak onaylandı.` : `${updated.name} kaptanlığı alındı.`);
}

async function resetManagedUserTime(userId) {
  if (!canManageWorkshopLocation()) { toast("Bu işlem yalnızca kurucu tarafından yapılabilir.", true); return; }
  const user = state.managerUsers?.find((item) => item.id === userId) || state.users.find((item) => item.id === userId);
  if (!user) { toast("Üye kaydı bulunamadı; liste yenilendi.", true); render(); return; }
  if (!window.confirm(`${user.name} adlı üyenin tüm çalışma süresini sıfırlamak istiyor musun?`)) return;
  const related = state.sessions.filter((s) => s.userId === userId);
  state.deletedSessionIds.delete(memberSessionId(userId));
  state.pendingSessionDeletes.delete(memberSessionId(userId));
  state.sessions = state.sessions.filter((s) => s.userId !== userId);
  const summary = {
    id: memberSessionId(userId),
    userId,
    recordType: "member-summary",
    totalMs: 0,
    dailyTotals: {},
    startedAt: Date.now(),
    endedAt: Date.now(),
    activeSession: false,
    isInside: false,
    updatedAt: Date.now()
  };
  state.sessions.unshift(summary);
  saveLocal();
  if (state.firebaseReady) {
    const { doc, deleteDoc } = state.firestore;
    await Promise.all(related.filter((s) => s.id !== summary.id).map((s) => deleteDoc(doc(dbCollection("sessions"), s.id)).catch(() => {})));
    await saveSession(summary);
  }
  render();
  toast(`${user.name} adlı üyenin süresi sıfırlandı.`);
}

async function deleteManagedUser(userId) {
  if (!canManageWorkshopLocation()) { toast("Bu işlem yalnızca kurucu tarafından yapılabilir.", true); return; }
  const user = state.managerUsers?.find((item) => item.id === userId) || state.users.find((item) => item.id === userId);
  if (!user) { toast("Üye kaydı bulunamadı; liste yenilendi.", true); render(); return; }
  if (user.id === state.currentUserId || canManageWorkshopLocation(user)) { toast("Kurucu hesabı silinemez.", true); return; }
  if (!state.firebaseReady || !state.usersSnapshotReady || !state.sessionsSnapshotReady) { toast("Kayıtları Firestore’dan yüklemeyi bekle, sonra yeniden dene.", true); return; }
  if (!window.confirm(`${user.name} adlı üyenin profilini ve tüm oturum kayıtlarını kalıcı olarak silmek istiyor musun?`)) return;
  const relatedSessions = state.sessions.filter((session) => session.userId === user.id);
  try {
    await state.writeQueue;
    state.pendingUserDeletes.add(user.id);
    state.deletedUserIds.add(user.id);
    state.pendingUserWrites.delete(user.id);
    relatedSessions.forEach((session) => { state.pendingSessionDeletes.add(session.id); state.deletedSessionIds.add(session.id); });
    saveLocal();
    const { collection, deleteDoc, doc, getDocsFromServer } = state.firestore;
    await Promise.all([
      ...relatedSessions.map((session) => deleteDoc(doc(dbCollection("sessions"), session.id))),
      deleteDoc(doc(dbCollection("users"), user.id))
    ]);
    const refreshedUsers = await getDocsFromServer(collection(state.db, "teams", TEAM_ID, "users"));
    if (refreshedUsers.docs.some((profile) => profile.id === user.id)) throw new Error("Silinen profil Firestore listesinden henüz düşmedi.");
    relatedSessions.forEach((session) => { state.pendingSessionDeletes.delete(session.id); state.deletedSessionIds.add(session.id); });
    state.pendingUserDeletes.delete(user.id);
    state.pendingUserWrites.delete(user.id);
    state.deletedUserIds.add(user.id);
    state.knownRemoteUserIds.delete(user.id);
    state.sessions = state.sessions.filter((session) => session.userId !== user.id);
    state.users = refreshedUsers.docs
      .map((profile) => ({ id: profile.id, ...profile.data() }))
      .filter((profile) => !state.deletedUserIds.has(profile.id) && !state.pendingUserDeletes.has(profile.id));
    state.knownRemoteUserIds = new Set(state.users.map((profile) => profile.id));
    if (state.deviceOwnerId === user.id) state.deviceOwnerId = null;
    saveLocal();
    render();
    toast(`${user.name} ve ${relatedSessions.length} oturum kaydı silindi.`);
  } catch (error) {
    console.error("Üye kaydı silinemedi.", error);
    setSync("error", "Silme başarısız");
    toast("Kayıt silinemedi. Bağlantıyı kontrol edip yeniden dene.", true);
  }
}

async function terminateManagedSessions(userId) {
  if (!canManageWorkshopLocation()) { toast("Bu işlem yalnızca kurucu tarafından yapılabilir.", true); return; }
  if (!state.firebaseReady || !state.usersSnapshotReady || !state.sessionsSnapshotReady) { toast("Kayıtları Firestore’dan yüklemeyi bekle, sonra yeniden dene.", true); return; }
  const user = state.users.find((item) => item.id === userId) || state.managerUsers.find((item) => item.id === userId);
  if (!user) { toast("Üye kaydı bulunamadı; liste yenilendi.", true); render(); return; }
  const activeSessions = activeSessionsFor(user.id);
  if (!activeSessions.length) { toast("Bu üyenin açık oturumu yok."); render(); return; }
  closeActiveSessionsNow(user);
  saveLocal();
  render();
  const results = await Promise.all(activeSessions.map((session) => saveSession(session)));
  if (results.some((result) => result === false)) { toast("Oturum cihazda kapatıldı; Firestore eşitlemesi yeniden denenecek.", true); return; }
  render();
  toast(`${user.name} adlı üyenin oturumu sonlandırıldı.`);
}

function setDepartmentFilter(department) {
  state.departmentFilter = department;
  document.querySelectorAll(".department-filter").forEach((button) => {
    const selected = button.dataset.department === department;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  const now = Date.now();
  renderDepartmentSummary();
  renderActive();
  renderDepartmentRanking();
  renderRanking(now);
}

function render() {
  const user = currentUser();
  const session = activeSession();
  const now = Date.now();
  const activeCard = $("checkCard");
  if (user) {
    $("headerName").textContent = user.name.split(" ")[0];
    $("avatarInitials").textContent = initials(user.name);
    $("greeting").innerHTML = `Merhaba, ${esc(user.name.split(" ")[0])}<span>.</span>`;
    $("welcomeSub").textContent = `${user.department} birimi · Bugünkü çalışmana hoş geldin.`;
    $("departmentPill").textContent = user.department.toLocaleUpperCase("tr-TR");
  } else {
    $("headerName").textContent = "Misafir";
    $("avatarInitials").textContent = "HH";
    $("greeting").innerHTML = `Merhaba<span>.</span>`;
    $("welcomeSub").textContent = "Atölye çalışmalarını takip etmeye hazır mısın?";
    $("departmentPill").textContent = "BİRİMİN";
  }
  const isCheckedIn = Boolean(session);
  if (isCheckedIn) {
    activeCard.classList.add("is-active");
    $("statusKicker").textContent = "ATÖLYEDE GEÇEN SÜRE";
    $("statusTitle").textContent = "Atölyedesin, kolay gelsin!";
    $("statusDetail").textContent = `Giriş saatin ${formatTime(session.startedAt)} · Süren canlı olarak sayılıyor`;
    $("timer").innerHTML = clockDuration(sessionClockMs(session, now)).replaceAll(":", "<span>:</span>");
    $("timerCaption").innerHTML = "SAAT&nbsp;&nbsp;&nbsp; DAKİKA&nbsp;&nbsp;&nbsp; SANİYE";
    $("lastAction").textContent = `Giriş: ${formatTime(session.startedAt)}`;
  } else {
    activeCard.classList.remove("is-active");
    $("statusKicker").textContent = "ATÖLYE DURUMUN";
    $("statusTitle").textContent = user ? "Şu an atölyede değilsin" : "Henüz giriş yapmadın";
    $("statusDetail").textContent = user ? "Kayıtlı atölye konumundayken süren aktif olur." : "Hazır olduğunda giriş yaparak süreni başlat.";
    $("timer").innerHTML = "00<span>:</span>00<span>:</span>00";
    $("timerCaption").innerHTML = "SAAT&nbsp;&nbsp;&nbsp; DAKİKA&nbsp;&nbsp;&nbsp; SANİYE";
    $("lastAction").textContent = user ? "Bugünkü çalışmanı takip et" : "Giriş yapmak için dokun";
  }
  if (!isCheckedIn && state.qrEntryPending) {
    $("statusDetail").textContent = user ? "QR isteği alındı; profil ve oturum bilgileri yüklenince işlem yapılacak." : "QR isteği alındı. Hesabını seçip giriş yaptığında işlem devam edecek.";
    $("lastAction").textContent = "QR oturumu işleniyor";
  } else if (!isCheckedIn && state.qrResultMessage) {
    $("statusDetail").textContent = state.qrResultMessage;
    $("lastAction").textContent = state.qrResultMessage;
  } else if (isCheckedIn && state.qrResultMessage) {
    $("statusDetail").textContent = `${state.qrResultMessage} · Giriş saatin ${formatTime(session.startedAt)} · Süren canlı olarak sayılıyor`;
  }
  const total = user ? totalMs(user.id, now) : 0;
  $("totalTime").textContent = prettyDuration(total);
  const todays = session ? sessionClockMs(session, now) : 0;
  $("todayTime").textContent = prettyDuration(todays);
  $("todayDate").textContent = new Intl.DateTimeFormat("tr-TR", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
  $("locationText").textContent = state.location ? `${state.location.source === "default" ? "Sabit varsayılan" : "Kayıtlı konum"} · ±${Number(state.location.accuracy || 0)} m` : "Önce atölye GPS konumunu ayarla";
  $("locationState").textContent = state.location ? `${MAX_MESAFE_METRE} M` : "GEREKLİ";
  $("setLocationButton").hidden = !canUpdateWorkshopLocation(user);
  $("setLocationButton").disabled = !canUpdateWorkshopLocation(user);
  $("setLocationButton").textContent = state.location ? "Atölye Konumunu Güncelle" : "Şu Anki Konumumu Atölye Olarak Ayarla";
  $("resetLocationButton").hidden = !canManageWorkshopLocation(user) || !configuredDefaultWorkshopLocation();
  $("accountSignOut").hidden = !user;

  const allowRanking = canViewRanking(user);
  const rankingTab = document.querySelector('[data-tab="rankingPanel"], [data-panel="rankingPanel"], #rankingTab');
  if (rankingTab) rankingTab.hidden = !allowRanking;
  if ($("rankingPanel")) {
    const activeTab = document.querySelector(".tab.active")?.dataset.tab || "activePanel";
    $("rankingPanel").hidden = !allowRanking || activeTab !== "rankingPanel";
  }

  renderDepartmentSummary();
  renderActive();
  renderDepartmentRanking();
  renderRanking(now);
  renderManagerPanel(now);
}

function setTheme(theme) {
  document.body.classList.toggle("light", theme === "light");
  $("themeIcon").textContent = theme === "light" ? "☼" : "☾";
  localStorage.setItem("hicazTheme", theme);
}
function setTab(panelId) {
  if (panelId === "rankingPanel" && !canViewRanking()) panelId = "activePanel";
  for (const button of document.querySelectorAll(".tab")) {
    const selected = button.dataset.tab === panelId;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-selected", String(selected));
  }
  $("activePanel").hidden = panelId !== "activePanel";
  $("rankingPanel").hidden = !canViewRanking() || panelId !== "rankingPanel";
}
function setRankingView() {
  if ($("departmentRankView")) $("departmentRankView").hidden = true;
  if ($("peopleRankView")) $("peopleRankView").hidden = false;
  if ($("departmentRankTab")) {
    $("departmentRankTab").hidden = true;
    $("departmentRankTab").classList.remove("active");
    $("departmentRankTab").setAttribute("aria-selected", "false");
  }
  if ($("peopleRankTab")) {
    $("peopleRankTab").classList.add("active");
    $("peopleRankTab").setAttribute("aria-selected", "true");
  }
}

function captureWorkshopQrRequest() {
  let matchedKeys = [];
  try {
    const url = new URL(window.location.href);
    const accepted = new Set(["workshopqr", "qr", "code", "atolye"]);
    matchedKeys = [...new Set([...url.searchParams.keys()].filter((key) => accepted.has(key.toLowerCase())))];
    const navigationType = performance.getEntriesByType("navigation")[0]?.type || "navigate";
    const markerKey = qrSessionMarkerKey();
    let marker = "";
    try { marker = sessionStorage.getItem(markerKey) || ""; }
    catch (error) { console.warn("QR tek-sefer işareti okunamadı:", error); }
    if (matchedKeys.length) {
      matchedKeys.forEach((key) => url.searchParams.delete(key));
      try { window.history.replaceState({}, "", url); }
      catch (error) { console.warn("QR parametresi adres çubuğundan temizlenemedi:", error); }
      if (navigationType === "reload" && marker === "done") return false;
      setQrSessionMarker("pending");
      return true;
    }
    if (marker === "pending") return true;
    const referrer = document.referrer ? new URL(document.referrer) : null;
    if (!referrer || referrer.origin === window.location.origin) return false;
    if (navigationType === "reload" || (navigationType === "back_forward" && marker === "done")) return false;
    setQrSessionMarker("pending");
    return true;
  } catch (error) {
    console.error("QR bağlantısı okunamadı:", error);
    return matchedKeys.length > 0;
  }
}

function boot() {
  readLocal();
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY || !event.newValue) return;
    try {
      const shared = JSON.parse(event.newValue);
      const nextUserId = shared.rememberMe === false ? null : (shared.currentUserId || null);
      if (nextUserId !== state.currentUserId) {
        state.currentUserId = nextUserId;
        state.deviceOwnerId = shared.deviceOwnerId || nextUserId;
        state.activeSessionId = null;
        state.outsideLocationSamples = 0;
      }
      if (Array.isArray(shared.sessions)) {
        const byId = new Map(state.sessions.map((session) => [session.id, session]));
        for (const incoming of shared.sessions) {
          if (!incoming?.id) continue;
          const existing = byId.get(incoming.id);
          byId.set(incoming.id, existing ? reconcileSession(existing, prepareRemoteSession(incoming)).session : incoming);
        }
        state.sessions = deduplicateSessions([...byId.values()]);
      }
      if (isValidWorkshopLocation(shared.location)) state.location = shared.location;
      state.locationReady = true;
      render();
      if (currentUser()) void afterAuthenticatedSessionStart(currentUser());
    } catch (error) {
      console.warn("Diğer sekmeden gelen oturum bilgisi okunamadı.", error);
    }
  });
  state.qrEntryPending = captureWorkshopQrRequest();
  state.locationReady = Boolean(state.location);
  setTheme(localStorage.getItem("hicazTheme") || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));
  $("authForm").addEventListener("submit", handleAuth);
  $("themeToggle").addEventListener("click", () => setTheme(document.body.classList.contains("light") ? "dark" : "light"));
  $("modalClose").addEventListener("click", closeAuth);
  document.querySelectorAll(".auth-tab").forEach((tab) => tab.addEventListener("click", () => switchMode(tab.dataset.mode)));
  document.querySelectorAll(".tab").forEach((tab) => tab.addEventListener("click", () => setTab(tab.dataset.tab)));
  document.querySelectorAll(".ranking-switch-button").forEach((button) => button.addEventListener("click", () => setRankingView("people")));
  $("departmentRankingList").addEventListener("click", (event) => {
    const row = event.target.closest(".department-rank-row");
    if (row) { setDepartmentFilter(row.dataset.department); setRankingView("people"); }
  });
  document.querySelectorAll(".department-filter").forEach((button) => button.addEventListener("click", () => setDepartmentFilter(button.dataset.department)));
  $("departmentSummary").addEventListener("click", (event) => {
    const card = event.target.closest(".department-total");
    if (card) setDepartmentFilter(card.dataset.department);
  });
  $("profileButton").addEventListener("click", () => openAuth(state.users.length ? "login" : "register", true));
  $("accountSignOut").addEventListener("click", () => { $("managerPanel").hidden = true; signOut(); });
  $("managerUserList").addEventListener("click", (event) => {
    const button = event.target.closest("[data-manager-action]");
    if (!button || button.disabled) return;
    const { managerAction, userId } = button.dataset;
    button.disabled = true;
    const action = managerAction === "refresh" ? refreshManagerUsers(true)
      : managerAction === "approve-captain" ? setCaptainApproval(userId, true)
      : managerAction === "revoke-captain" ? setCaptainApproval(userId, false)
      : managerAction === "reset-time" ? resetManagedUserTime(userId)
      : managerAction === "delete" ? deleteManagedUser(userId)
      : managerAction === "close" ? terminateManagedSessions(userId)
      : Promise.resolve();
    action.finally(() => { if (button.isConnected) button.disabled = false; });
  });
  $("setLocationButton").addEventListener("click", setWorkshopLocation);
  $("resetLocationButton").addEventListener("click", resetWorkshopLocation);
  $("pinRecoveryButton").addEventListener("click", () => { $("pinRecoveryBox").hidden = false; $("resetName").focus(); });
  $("resetPinSubmit").addEventListener("click", resetPin);
  $("fullName").addEventListener("input", (event) => { if (state.authMode === "login") event.currentTarget.value = event.currentTarget.value.slice(0, 60); });
  $("pin").addEventListener("input", (event) => { event.currentTarget.value = event.currentTarget.value.replace(/\D/g, "").slice(0, 4); });
  $("resetPin").addEventListener("input", (event) => { event.currentTarget.value = event.currentTarget.value.replace(/\D/g, "").slice(0, 4); });
  $("todayDate").textContent = new Intl.DateTimeFormat("tr-TR", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
  setRankingView("people");
  render();
  state.timerHandle = setInterval(render, 1000);
  const safeLocationCheck = () => {
    if (state.locationCheckBusy) return;
    void checkActiveWorkshopLocation().catch((error) => console.error("Konum kontrolü tamamlanamadı:", error));
  };
  state.locationMonitorHandle = setInterval(safeLocationCheck, LOCATION_CHECK_INTERVAL_MS);
  state.heartbeatHandle = setInterval(() => {
    void sendHeartbeat().catch((error) => console.warn("Oturum nabzı gönderilemedi:", error));
    void flushDirtySessions().catch((error) => console.warn("Bekleyen oturumlar eşitlenemedi:", error));
  }, HEARTBEAT_INTERVAL_MS);
  document.addEventListener("visibilitychange", () => {
    try {
      if (document.visibilityState === "visible") {
        safeLocationCheck();
        void sendHeartbeat().catch(() => {});
      }
    } catch (error) {
      console.error("Görünürlük konum kontrolü başlatılamadı:", error);
    }
  });
  window.addEventListener("focus", () => {
    try {
      safeLocationCheck();
    } catch (error) {
      console.error("Odak konum kontrolü başlatılamadı:", error);
    }
  });
  const cached = currentUser();
  if (!cached && state.qrEntryPending) {
    $("authModal").hidden = true;
    $("lastAction").textContent = "QR beklemede · hesap seçmek için profiline dokun";
    toast("QR hazır. Hesabını profilden seçip giriş yaptığında konum kontrolü devam eder.");
  } else if (!cached) {
    openAuth(state.users.length ? "login" : "register");
  } else {
    $("authModal").hidden = true;
  }
  if (cached) {
    if (state.qrEntryPending) {
      void toggleQRSession().catch((error) => console.error("QR oturumu başlatılamadı:", error));
    } else {
      safeLocationCheck();
    }
  }
  connectFirebase();
}
try { boot(); }
catch (error) { console.error("App startup failed:", error); }
