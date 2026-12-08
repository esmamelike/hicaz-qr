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

const MAX_MESAFE_METRE = 100;
const KONUM_KONTROLU_AKTIF = true;
const WORKSHOP_QR_TOKEN = "hicaz-hyperloop";
const LOCATION_CHECK_INTERVAL_MS = 30000;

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
  pendingSessionWrites: new Set(),
  userIdAliases: {},
  activeSessionId: null,
  location: null,
  departmentFilter: "Tümü",
  authMode: "login",
  db: null,
  auth: null,
  firestore: null,
  firebaseReady: false,
  usersSnapshotReady: false,
  sessionsSnapshotReady: false,
  cleanupPromise: null,
  checkBusy: false,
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
  managerLastRefresh: 0
};

const RETIRED_USER_IDS = ["57275721-4ce6-4b23-b78a-57741027f086", "a5cff2a2-f789-42a1-bf22-afca68f4d242"];
const PRESERVED_PROFILE_IDS = ["7a5d69de-8e16-40fe-8511-acf5e7f78d8f", "c5963261-3840-49a4-922a-d559d024d1a9", "308bcf06-9084-4c9b-97e9-814941520829"];
const FOUNDER_PROFILE_IDS = ["7a5d69de-8e16-40fe-8511-acf5e7f78d8f", "c5963261-3840-49a4-922a-d559d024d1a9"];

const esc = (value = "") =>
  String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

const initials = (name = "") =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || "")
    .join("")
    .toLocaleUpperCase("tr-TR") || "HH";

const currentUser = () => state.users.find((user) => user.id === state.currentUserId) || null;

const canManageWorkshopLocation = (user = currentUser()) =>
  Boolean(user && normalizedProfileName(user) === "esma melike dolmus" && FOUNDER_PROFILE_IDS.includes(user.id));

const normalizeName = (value) =>
  String(value || "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/gu, " ")
    .toLocaleLowerCase("tr-TR")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ı/g, "i");

const cleanDisplayName = (value) => String(value || "").normalize("NFKC").trim().replace(/\s+/gu, " ");

const stableUserDocumentId = (nameKey) =>
  `member-${[...new TextEncoder().encode(normalizeName(nameKey))].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;

const normalizedProfileName = (user) => normalizeName(user?.nameKey || user?.name || "");

const displayProfileName = (user) => {
  const name = cleanDisplayName(user?.name);
  if (!name) return "";
  const key = normalizedProfileName(user);
  return normalizeName(name) === key
    ? name
    : cleanDisplayName(user?.nameKey).replace(/(^|\s)\p{L}/gu, (match) => match.toLocaleUpperCase("tr-TR"));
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

const asDate = (value) => {
  try {
    if (value === undefined || value === null || value === "") return new Date(NaN);
    if (value instanceof Date) return value;
    if (typeof value === "number") return new Date(value);
    if (typeof value?.toDate === "function") return value.toDate();
    return new Date(value);
  } catch {
    return new Date(NaN);
  }
};

const sessionStartMs = (session) => {
  if (!session) return NaN;
  const raw = session.sessionStartTime ?? session.startedAt ?? session.startTime;
  if (raw === undefined || raw === null) return NaN;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : NaN;
  const ms = asDate(raw).getTime();
  return Number.isFinite(ms) ? ms : NaN;
};

const mergeDailyTotals = (a = {}, b = {}) => {
  const merged = { ...(a && typeof a === "object" ? a : {}) };
  if (b && typeof b === "object") {
    for (const [key, value] of Object.entries(b)) {
      const next = Math.max(0, Number(value) || 0);
      const prev = Math.max(0, Number(merged[key]) || 0);
      if (next > prev) merged[key] = next;
    }
  }
  return merged;
};

const addDailyTotals = (base = {}, extra = {}) => {
  const combined = { ...(base && typeof base === "object" ? base : {}) };
  if (extra && typeof extra === "object") {
    for (const [key, value] of Object.entries(extra)) {
      combined[key] = Math.max(0, Number(combined[key]) || 0) + Math.max(0, Number(value) || 0);
    }
  }
  return combined;
};

const durationMs = (session, now = Date.now()) => {
  const start = sessionStartMs(session);
  if (isMemberSummary(session)) {
    const saved = Math.max(0, Number(session.totalMs) || 0);
    return session?.endedAt || !Number.isFinite(start) ? saved : saved + Math.max(0, now - start);
  }
  const end = session?.endedAt ? asDate(session.endedAt).getTime() : now;
  return Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : 0;
};

const totalMs = (userId, now = Date.now()) =>
  state.sessions
    .filter((session) => session.userId === userId)
    .reduce((sum, session) => sum + durationMs(session, now), 0);

const localDateKey = (value) => {
  const date = value instanceof Date ? value : asDate(value);
  if (!Number.isFinite(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

const sessionClockMs = (session, now = Date.now()) => {
  if (!session || session.endedAt) return 0;
  const start = sessionStartMs(session);
  return Number.isFinite(start) ? Math.max(0, now - start) : 0;
};

const prettyDuration = (ms) => {
  const minutes = ms > 0 ? Math.max(1, Math.ceil(ms / 60000)) : 0;
  return `${Math.floor(minutes / 1440)} gün ${Math.floor(minutes / 60) % 24} saat ${minutes % 60} dakika`;
};

const clockDuration = (ms) => {
  const seconds = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
};

const formatTime = (value) => {
  const date = asDate(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("tr-TR", { hour: "2-digit", minute: "2-digit" }).format(date)
    : "--:--";
};

function hasValidWorkshopQrParam() {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("workshopQR") === WORKSHOP_QR_TOKEN;
  } catch {
    return false;
  }
}

function isZeroDurationSession(session, now = Date.now()) {
  if (isMemberSummary(session) && durationMs(session, now) > 0) return false;
  return !Number.isFinite(sessionStartMs(session)) || Boolean(session.endedAt && durationMs(session, now) <= 0);
}

function isNamedTestProfile(user) {
  const name = normalizeName(user.nameKey || user.name);
  return name.includes("sülo") || /(^|[^a-z0-9])(test|deneme)(?=$|[^a-z0-9])/.test(name);
}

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
  const score = (user) =>
    state.sessions
      .filter((session) => session.userId === user.id && !isZeroDurationSession(session))
      .reduce((sum, session) => sum + durationMs(session), 0);
  for (const [, group] of groups) {
    group.sort(
      (a, b) =>
        score(b) - score(a) ||
        Number(b.id === state.currentUserId) - Number(a.id === state.currentUserId) ||
        Number(Boolean(b.pinHash)) - Number(Boolean(a.pinHash)) ||
        (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0)
    );
    const winner = { ...group[0] };
    canonical.push(winner);
    for (const duplicate of group.slice(1)) {
      state.userIdAliases[duplicate.id] = winner.id;
      state.deletedUserIds.add(duplicate.id);
      state.pendingUserDeletes.add(duplicate.id);
      state.sessions = state.sessions.map((session) =>
        session.userId === duplicate.id ? { ...session, userId: winner.id } : session
      );
      if (state.currentUserId === duplicate.id) state.currentUserId = winner.id;
      if (state.deviceOwnerId === duplicate.id) state.deviceOwnerId = winner.id;
    }
  }
  Object.keys(state.userIdAliases).forEach((id) => {
    state.userIdAliases[id] = canonicalUserId(id);
  });
  invalid.forEach((id) => {
    state.deletedUserIds.add(id);
    state.pendingUserDeletes.add(id);
  });
  state.users = canonical;
  state.sessions = state.sessions.map((session) =>
    canonicalUserId(session.userId) !== session.userId ? { ...session, userId: canonicalUserId(session.userId) } : session
  );
  if (state.currentUserId) state.currentUserId = canonicalUserId(state.currentUserId);
  if (state.deviceOwnerId) state.deviceOwnerId = canonicalUserId(state.deviceOwnerId);
  return state.users;
}

function sessionFingerprint(session) {
  const start = sessionStartMs(session);
  const end = session.endedAt ? asDate(session.endedAt).getTime() : "active";
  const summary = isMemberSummary(session);
  return `${session.userId}|${summary ? "summary" : "visit"}|${start}|${end}|${summary ? Number(session.totalMs) || 0 : ""}|${summary ? JSON.stringify(session.dailyTotals || {}) : ""}`;
}

function sanitizeSessionRecord(session) {
  if (!session || typeof session !== "object" || !session.id || !session.userId) return null;
  const userId = canonicalUserId(session.userId);
  if (state.deletedSessionIds.has(session.id) || state.pendingSessionDeletes.has(session.id)) return null;
  const summary = isMemberSummary(session) || session.id === memberSessionId(userId);
  const startMs = sessionStartMs(session);
  const rawTotal = Number(session.totalMs);
  const safeTotalMs = Number.isFinite(rawTotal) ? Math.max(0, rawTotal) : 0;
  const hasEndedAt = session.endedAt !== undefined && session.endedAt !== null && session.endedAt !== "";
  const endMs = hasEndedAt ? asDate(session.endedAt).getTime() : NaN;

  if (!Number.isFinite(startMs) && (!summary || safeTotalMs <= 0)) return null;
  if (!hasEndedAt && !Number.isFinite(startMs)) return null;
  if (!summary && hasEndedAt && (!Number.isFinite(endMs) || endMs <= startMs)) return null;

  const normalized = { ...session, userId };
  if (summary) {
    normalized.recordType = "member-summary";
    normalized.totalMs = safeTotalMs;
    normalized.dailyTotals =
      session.dailyTotals && typeof session.dailyTotals === "object" ? { ...session.dailyTotals } : {};
  }
  if (hasEndedAt && !Number.isFinite(endMs)) {
    normalized.endedAt = Number.isFinite(startMs) ? startMs : Date.now();
  }
  return normalized;
}

function deduplicateSessions(sessions) {
  const seen = new Set();
  const result = [];
  const ordered = [...sessions].sort(
    (a, b) => Number(b?.id === memberSessionId(b?.userId)) - Number(a?.id === memberSessionId(a?.userId))
  );
  for (const rawSession of ordered) {
    const session = sanitizeSessionRecord(rawSession);
    if (!session) {
      if (rawSession?.id) state.deletedSessionIds.add(rawSession.id);
      continue;
    }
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

const activeSessionsFor = (userId) =>
  userId
    ? state.sessions
        .filter(
          (item) =>
            item.userId === userId &&
            !item.endedAt &&
            Number.isFinite(sessionStartMs(item))
        )
        .sort(
          (a, b) =>
            Number(isMemberSummary(b)) - Number(isMemberSummary(a)) ||
            sessionStartMs(a) - sessionStartMs(b)
        )
    : [];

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
    state.users.forEach((user) => {
      delete user.email;
      delete user.emailKey;
    });
    state.sessions = Array.isArray(saved.sessions) ? saved.sessions : [];
    state.rememberMe = saved.rememberMe !== false;
    state.currentUserId = state.rememberMe ? saved.currentUserId || null : null;
    state.knownRemoteUserIds = new Set(saved.knownRemoteUserIds || []);
    state.knownRemoteSessionIds = new Set(saved.knownRemoteSessionIds || []);
    state.deletedUserIds = new Set(saved.deletedUserIds || []);
    state.deletedSessionIds = new Set(saved.deletedSessionIds || []);
    state.pendingUserDeletes = new Set((saved.pendingUserDeletes || []).filter((id) => state.deletedUserIds.has(id)));
    state.pendingSessionDeletes = new Set((saved.pendingSessionDeletes || []).filter((id) => state.deletedSessionIds.has(id)));
    state.pendingUserWrites = new Set(saved.pendingUserWrites || []);
    state.pendingSessionWrites = new Set(saved.pendingSessionWrites || []);
    state.userIdAliases = saved.userIdAliases || {};
    RETIRED_USER_IDS.forEach((id) => {
      state.deletedUserIds.add(id);
      state.pendingUserDeletes.add(id);
    });
    PRESERVED_PROFILE_IDS.forEach((id) => {
      state.deletedUserIds.delete(id);
      state.pendingUserDeletes.delete(id);
    });
    state.activeSessionId = saved.activeSessionId || null;
    state.location = saved.location || null;
    state.deviceId = localStorage.getItem(DEVICE_ID_KEY);
    if (!state.deviceId) {
      state.deviceId = crypto.randomUUID
        ? crypto.randomUUID()
        : `d-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(DEVICE_ID_KEY, state.deviceId);
    }
    state.deviceOwnerId =
      saved.deviceOwnerId ||
      saved.currentUserId ||
      state.users.find((user) => user.deviceId === state.deviceId)?.id ||
      state.users[0]?.id ||
      null;

    const owner = state.users.find((user) => user.id === state.deviceOwnerId);
    if (owner && !owner.deviceId) owner.deviceId = state.deviceId;
    canonicalizeProfiles();

    const savedActive = saved.activeSession && typeof saved.activeSession === "object" ? saved.activeSession : null;
    const savedActiveUserId = canonicalUserId(
      savedActive?.userId || (saved.isInside ? state.currentUserId || state.deviceOwnerId : null)
    );
    const savedActiveStart = asDate(
      saved.sessionStartTime ?? savedActive?.sessionStartTime ?? savedActive?.startedAt ?? savedActive?.startTime
    ).getTime();

    if (
      (saved.isInside || savedActive?.isInside || savedActive?.activeSession) &&
      savedActiveUserId &&
      Number.isFinite(savedActiveStart)
    ) {
      if (!state.currentUserId && state.rememberMe) state.currentUserId = savedActiveUserId;
      const sid = savedActive?.id || memberSessionId(savedActiveUserId);
      const existing = state.sessions.find((s) => s.id === sid);
      if (existing) {
        Object.assign(existing, {
          userId: savedActiveUserId,
          startedAt: savedActiveStart,
          startTime: savedActiveStart,
          sessionStartTime: savedActiveStart,
          sessionDate: localDateKey(new Date(savedActiveStart)),
          endedAt: null,
          activeSession: true,
          isInside: true
        });
      } else {
        state.sessions.unshift({
          id: sid,
          userId: savedActiveUserId,
          recordType: "member-summary",
          totalMs: Math.max(0, Number(savedActive?.totalMs) || 0),
          dailyTotals: savedActive?.dailyTotals || {},
          startedAt: savedActiveStart,
          startTime: savedActiveStart,
          sessionStartTime: savedActiveStart,
          sessionDate: localDateKey(new Date(savedActiveStart)),
          endedAt: null,
          activeSession: true,
          isInside: true
        });
      }
      state.activeSessionId = sid;
    }

    state.sessions = deduplicateSessions(state.sessions);
    state.authMode = state.users.length ? "login" : "register";
    saveLocal();
  } catch {
    state.users = [];
    state.sessions = [];
    state.currentUserId = null;
    state.activeSessionId = null;
    state.authMode = "register";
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
      session.sessionDate = isActive
        ? localDateKey(new Date(startedAt))
        : session.sessionDate || (Number.isFinite(startedAt) ? localDateKey(new Date(startedAt)) : "");
    });
    const active = activeSessionFor(state.currentUserId);
    const startTime = active ? sessionStartMs(active) : null;
    state.activeSessionId = active?.id || null;
    const activeSnapshot = active
      ? {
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
        }
      : null;

    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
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
        pendingSessionWrites: [...state.pendingSessionWrites],
        userIdAliases: state.userIdAliases
      })
    );
  } catch (error) {
    console.warn("Yerel kayıt yapılamadı; Firestore bağlantısı kullanılacak.", error);
  }
}

function mergeRemoteUsers(remoteUsers) {
  const remoteIds = new Set(remoteUsers.map((user) => user.id));
  state.knownRemoteUserIds.forEach((id) => {
    if (remoteIds.has(id)) return;
    const local = state.users.find((user) => user.id === id);
    if (!local) return;
    if (
      (id === state.currentUserId || id === state.deviceOwnerId) &&
      !isNamedTestProfile(local) &&
      DEPARTMENTS.includes(local.department) &&
      normalizedProfileName(local)
    ) {
      state.pendingUserWrites.add(id);
    } else {
      state.deletedUserIds.add(id);
    }
  });
  remoteIds.forEach((id) => state.knownRemoteUserIds.add(id));
  const localProfiles = [...state.users];
  const remoteNameKeys = new Set(remoteUsers.map(normalizedProfileName).filter(Boolean));
  const localCandidates = state.users.filter(
    (user) =>
      state.pendingUserWrites.has(user.id) &&
      !remoteIds.has(user.id) &&
      !remoteNameKeys.has(normalizedProfileName(user)) &&
      !state.deletedUserIds.has(user.id)
  );
  const oldSessionOwners = new Map(state.sessions.map((session) => [session.id, session.userId]));
  canonicalizeProfiles(remoteUsers);
  state.users = state.users.map((remote) => {
    const key = normalizedProfileName(remote);
    const localMatches = localProfiles
      .filter((user) => normalizedProfileName(user) === key)
      .sort(
        (a, b) =>
          Number(b.id === state.currentUserId) - Number(a.id === state.currentUserId) ||
          Number(Boolean(b.pinHash)) - Number(Boolean(a.pinHash))
      );
    const local = localMatches[0];
    if (local && local.id !== remote.id) {
      state.userIdAliases[local.id] = remote.id;
      state.deletedUserIds.add(local.id);
      state.pendingUserDeletes.add(local.id);
      state.pendingUserWrites.delete(local.id);
      if (state.currentUserId === local.id) state.currentUserId = remote.id;
      if (state.deviceOwnerId === local.id) state.deviceOwnerId = remote.id;
      state.sessions = state.sessions.map((session) =>
        session.userId === local.id ? { ...session, userId: remote.id } : session
      );
    }
    const pendingLocal = Boolean(local && state.pendingUserWrites.has(remote.id));
    return {
      ...local,
      ...remote,
      name: pendingLocal && local.name ? local.name : remote.name,
      nameKey: pendingLocal && local.nameKey ? local.nameKey : remote.nameKey,
      department: pendingLocal && DEPARTMENTS.includes(local.department) ? local.department : remote.department,
      pinHash: pendingLocal ? local.pinHash || remote.pinHash || "" : remote.pinHash || local?.pinHash || "",
      deviceId: remote.deviceId || local?.deviceId || ""
    };
  });
  state.sessions
    .filter((session) => oldSessionOwners.has(session.id) && oldSessionOwners.get(session.id) !== session.userId)
    .forEach((session) => saveSession(session));
  const remoteCanonicalIds = new Set(state.users.map((user) => user.id));
  const cleanedRemote = state.users
    .filter((user) => !state.deletedUserIds.has(user.id) && !state.pendingUserDeletes.has(user.id))
    .map((user) => {
      const cleaned = { ...user };
      delete cleaned.email;
      delete cleaned.emailKey;
      return cleaned;
    });
  const localOnly = localCandidates.filter(
    (user) => !remoteCanonicalIds.has(user.id) && !state.pendingUserDeletes.has(user.id)
  );
  state.users = [...cleanedRemote, ...localOnly];
  canonicalizeProfiles();
  if (state.deviceOwnerId && !state.users.some((user) => user.id === state.deviceOwnerId)) {
    state.deviceOwnerId = state.currentUserId || state.users.find((user) => user.deviceId === state.deviceId)?.id || null;
  }
  if (!state.currentUserId && !state.activeSessionId) {
    state.authMode = state.users.length ? "login" : "register";
  }
  saveLocal();
  localOnly
    .filter((user) => state.pendingUserWrites.has(user.id) && !state.pendingUserDeletes.has(user.id))
    .forEach((user) => saveUser(user));
  remoteUsers
    .filter((user) => user.email || user.emailKey)
    .filter((user) => !state.deletedUserIds.has(user.id))
    .forEach((user) => saveUser(user));
}

function mergeRemoteSessions(remoteSessions) {
  const localById = new Map(state.sessions.map((session) => [session.id, session]));
  const remoteIds = new Set(remoteSessions.map((session) => session.id));
  const aliasMigratedIds = new Set(
    remoteSessions.filter((session) => canonicalUserId(session.userId) !== session.userId).map((session) => session.id)
  );
  state.knownRemoteSessionIds.forEach((id) => {
    const local = localById.get(id);
    const isLocalActive = local && !local.endedAt && Number.isFinite(sessionStartMs(local));
    if (!remoteIds.has(id) && local && !isLocalActive && !state.pendingSessionWrites.has(id)) {
      state.deletedSessionIds.add(id);
    }
  });
  remoteIds.forEach((id) => state.knownRemoteSessionIds.add(id));
  const seenFingerprints = new Set();
  const visibleRemote = remoteSessions
    .map((session) =>
      canonicalUserId(session.userId) !== session.userId ? { ...session, userId: canonicalUserId(session.userId) } : session
    )
    .map((session) => sanitizeSessionRecord(session))
    .filter((session) => {
      if (!session) return false;
      const start = sessionStartMs(session);
      const end = session.endedAt ? asDate(session.endedAt).getTime() : "active";
      const fingerprint = `${session.userId}|${session.recordType || "legacy"}|${start}|${end}|${Number(session.totalMs) || 0}`;
      if (seenFingerprints.has(fingerprint)) {
        state.deletedSessionIds.add(session.id);
        state.pendingSessionDeletes.add(session.id);
        return false;
      }
      seenFingerprints.add(fingerprint);
      return !state.deletedSessionIds.has(session.id) && !state.pendingSessionDeletes.has(session.id);
    });

  const sessionsToSync = [];
  const merged = visibleRemote.map((remote) => {
    const local = localById.get(remote.id);
    if (!local) {
      if (aliasMigratedIds.has(remote.id)) sessionsToSync.push(remote);
      return remote;
    }
    const mergedTotalMs = local.needsTotalsMerge
      ? Math.max(0, Number(remote.totalMs) || 0) + Math.max(0, Number(local.unmergedLocalMs) || 0)
      : Math.max(Number(remote.totalMs) || 0, Number(local.totalMs) || 0);
    const mergedDailyTotals = local.needsTotalsMerge
      ? addDailyTotals(remote.dailyTotals, local.unmergedDailyTotals)
      : mergeDailyTotals(remote.dailyTotals, local.dailyTotals);

    if (!local.endedAt && Number.isFinite(sessionStartMs(local))) {
      const mergedActive = {
        ...remote,
        ...local,
        totalMs: mergedTotalMs,
        dailyTotals: mergedDailyTotals,
        endedAt: null,
        activeSession: true,
        isInside: true
      };
      delete mergedActive.needsTotalsMerge;
      delete mergedActive.unmergedLocalMs;
      delete mergedActive.unmergedDailyTotals;
      const remoteStart = asDate(remote.startedAt ?? remote.startTime).getTime();
      const localStart = sessionStartMs(mergedActive);
      const needsSync =
        Boolean(remote.endedAt) ||
        !Number.isFinite(remoteStart) ||
        Math.abs(remoteStart - localStart) > 1000 ||
        (Number(remote.totalMs) || 0) < mergedActive.totalMs ||
        state.pendingSessionWrites.has(mergedActive.id);
      if (needsSync) sessionsToSync.push(mergedActive);
      return mergedActive;
    }

    const localEnd = local.endedAt ? asDate(local.endedAt).getTime() || 0 : 0;
    const remoteEnd = remote.endedAt ? asDate(remote.endedAt).getTime() || 0 : 0;
    if (state.pendingSessionWrites.has(local.id) || localEnd > remoteEnd) {
      const mergedClosed = {
        ...remote,
        ...local,
        totalMs: mergedTotalMs,
        dailyTotals: mergedDailyTotals,
        endedAt: local.endedAt,
        activeSession: false,
        isInside: false,
        sessionStartTime: null
      };
      delete mergedClosed.needsTotalsMerge;
      delete mergedClosed.unmergedLocalMs;
      delete mergedClosed.unmergedDailyTotals;
      sessionsToSync.push(mergedClosed);
      return mergedClosed;
    }

    const mergedRemote = {
      ...local,
      ...remote,
      totalMs: mergedTotalMs,
      dailyTotals: mergedDailyTotals
    };
    delete mergedRemote.needsTotalsMerge;
    delete mergedRemote.unmergedLocalMs;
    delete mergedRemote.unmergedDailyTotals;
    if ((Number(remote.totalMs) || 0) < mergedRemote.totalMs) {
      sessionsToSync.push(mergedRemote);
    }
    return mergedRemote;
  });

  const localOnly = state.sessions
    .filter(
      (session) =>
        (!remoteIds.has(session.id) || state.pendingSessionDeletes.has(session.id)) &&
        !state.deletedSessionIds.has(session.id) &&
        state.users.some((user) => user.id === canonicalUserId(session.userId))
    )
    .map((session) => {
      if (!session.needsTotalsMerge) return session;
      const cleaned = { ...session };
      delete cleaned.needsTotalsMerge;
      delete cleaned.unmergedLocalMs;
      delete cleaned.unmergedDailyTotals;
      return cleaned;
    });
  sessionsToSync.push(...localOnly);
  const combinedSessions = deduplicateSessions([...merged, ...localOnly]);
  const activeSummaryByUser = new Map();
  combinedSessions.forEach((session) => {
    if (isMemberSummary(session) && !session.endedAt && Number.isFinite(sessionStartMs(session))) {
      activeSummaryByUser.set(session.userId, session);
    }
  });
  combinedSessions.forEach((session) => {
    const activeSummary = activeSummaryByUser.get(session.userId);
    if (activeSummary && session.id !== activeSummary.id && !session.endedAt) {
      const summaryStart = sessionStartMs(activeSummary);
      const staleStart = sessionStartMs(session);
      session.endedAt = Number.isFinite(staleStart) ? Math.max(summaryStart, staleStart) : summaryStart;
      session.sessionStartTime = null;
      session.activeSession = false;
      session.isInside = false;
      sessionsToSync.push(session);
    }
  });
  state.sessions = deduplicateSessions(combinedSessions).sort(
    (a, b) => (asDate(b.startedAt).getTime() || 0) - (asDate(a.startedAt).getTime() || 0)
  );
  saveLocal();
  sessionsToSync
    .filter((session) => (isMemberSummary(session) || !isZeroDurationSession(session)) && !state.pendingSessionDeletes.has(session.id))
    .forEach((session) => saveSession(session));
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
  if (!el) return;
  el.className = `cloud-status ${kind || ""}`;
  if (el.lastElementChild) el.lastElementChild.textContent = text;
}

function toast(message, error = false) {
  const el = $("toast");
  if (!el) return;
  el.textContent = message;
  el.className = `toast show${error ? " error" : ""}`;
  clearTimeout(state.toastHandle);
  state.toastHandle = setTimeout(() => {
    el.className = "toast";
  }, 2800);
}

async function connectFirebase() {
  if (!firebaseConfig.apiKey || !firebaseConfig.projectId || !firebaseConfig.appId) {
    state.firebaseConnecting = false;
    state.usersSnapshotReady = true;
    state.sessionsSnapshotReady = true;
    state.locationReady = true;
    setSync("offline", "Yerel önizleme");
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
      try {
        mergeRemoteUsers(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
        state.usersSnapshotReady = true;
        refreshAfterRemoteSnapshot();
      } catch (error) {
        console.error("Firestore user snapshot failed:", error);
        state.usersSnapshotReady = true;
      }
    }, (error) => {
      console.error(error);
      state.usersSnapshotReady = true;
      setSync("error", "Firestore erişim hatası");
    });
    onSnapshot(query(collection(state.db, "teams", TEAM_ID, "sessions"), orderBy("startedAt", "desc")), (snapshot) => {
      try {
        mergeRemoteSessions(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
        state.sessionsSnapshotReady = true;
        state.firebaseConnecting = false;
        refreshAfterRemoteSnapshot();
      } catch (error) {
        console.error("Firestore session snapshot failed:", error);
        state.sessionsSnapshotReady = true;
        state.firebaseConnecting = false;
      }
    }, (error) => {
      console.error(error);
      state.sessionsSnapshotReady = true;
      state.firebaseConnecting = false;
      setSync("error", "Firestore erişim hatası");
    });
    const locationRef = dbSdk.doc(state.db, "teams", TEAM_ID, "settings", "location");
    dbSdk.onSnapshot(locationRef, (snapshot) => {
      try {
        if (snapshot.exists()) {
          state.location = snapshot.data();
          saveLocal();
          render();
        } else if (state.location) {
          saveLocation(state.location, false);
        }
        state.locationReady = true;
        void checkActiveWorkshopLocation().catch((failure) => console.error("Location check failed:", failure));
      } catch (failure) {
        console.error("Workshop location listener failed:", failure);
        state.locationReady = true;
      }
    }, (error) => {
      console.error("Konum ayarı okunamadı", error);
      state.locationReady = true;
    });
  } catch (error) {
    console.warn("Firebase bağlantısı yok; yerel kayıt kullanılacak.", error);
    state.firebaseReady = false;
    state.firebaseConnecting = false;
    state.usersSnapshotReady = true;
    state.sessionsSnapshotReady = true;
    state.locationReady = true;
    setSync("offline", "Cihazda kayıtlı");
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

function dbCollection(type) {
  return state.firestore.collection(state.db, "teams", TEAM_ID, type);
}

function saveUser(user) {
  if (!state.firebaseReady) {
    state.pendingUserWrites.add(user.id);
    saveLocal();
    return Promise.resolve(false);
  }
  const { doc, setDoc } = state.firestore;
  return enqueueWrite(() =>
    setDoc(
      doc(dbCollection("users"), user.id),
      {
        name: user.name,
        nameKey: user.nameKey,
        email: state.firestore.deleteField(),
        emailKey: state.firestore.deleteField(),
        deviceId: user.deviceId || "",
        department: user.department,
        pinHash: user.pinHash,
        createdAt: user.createdAt
      },
      { merge: true }
    ).then(() => true)
  ).then((saved) => {
    if (saved) state.pendingUserWrites.delete(user.id);
    saveLocal();
    return saved;
  });
}

function saveSession(session) {
  if (!session?.id) return Promise.resolve(false);
  state.pendingSessionWrites.add(session.id);
  if (!state.firebaseReady) {
    saveLocal();
    return Promise.resolve(false);
  }
  const { doc, setDoc } = state.firestore;
  const startDate = asDate(session.startedAt ?? session.startTime ?? session.sessionStartTime);
  const safeStartDate = Number.isFinite(startDate.getTime()) ? startDate : new Date();
  const data = {
    userId: session.userId,
    startedAt: safeStartDate,
    startTime: safeStartDate
  };
  if (session.endedAt) {
    const endDate = asDate(session.endedAt);
    data.endedAt = Number.isFinite(endDate.getTime()) ? endDate : new Date();
    data.activeSession = false;
    data.isInside = false;
  } else {
    data.endedAt = null;
    data.activeSession = true;
    data.isInside = true;
  }
  if (isMemberSummary(session)) {
    data.recordType = "member-summary";
    if (!session.needsTotalsMerge) {
      data.totalMs = Math.max(0, Number(session.totalMs) || 0);
      data.dailyTotals = session.dailyTotals || {};
    }
  }
  return enqueueWrite(() =>
    setDoc(doc(dbCollection("sessions"), session.id), data, { merge: true }).then(() => {
      state.pendingSessionWrites.delete(session.id);
      setSync("", "Firestore'a bağlı");
      saveLocal();
      return true;
    })
  );
}

function refreshAfterRemoteSnapshot() {
  reconcileCurrentUser();
  render();
}

function saveLocation(location, notify = true) {
  state.location = location;
  state.locationReady = true;
  saveLocal();
  render();
  if (!state.firebaseReady) {
    if (notify) toast("Atölye konumu bu cihazda kaydedildi.");
    return Promise.resolve();
  }
  const { doc, setDoc } = state.firestore;
  return setDoc(doc(state.db, "teams", TEAM_ID, "settings", "location"), location, { merge: true })
    .then(() => {
      if (notify) toast("Atölye konumu Firestore'a kaydedildi.");
    })
    .catch((error) => {
      console.error("Konum ayarı kaydedilemedi", error);
      setSync("error", "Konum eşitlenemedi");
      if (notify) toast("Konum bu cihazda kaydedildi; Firestore eşitlemesi başarısız oldu.", true);
    });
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
  $("authDescription").textContent = isRegister
    ? "Atölye takibini başlatmak için bilgilerini gir."
    : "Hesabına devam etmek için adını ve 4 haneli PIN'ini gir.";
  $("nameLabel").hidden = false;
  $("fullName").hidden = false;
  $("nameLabel").textContent = isRegister ? "Ad Soyad" : "Kayıtlı Ad Soyad";
  $("fullName").placeholder = isRegister ? "Örn. Deniz Yılmaz" : "Kayıtta kullandığın ad soyad";
  $("departmentLabel").hidden = !isRegister;
  $("department").hidden = !isRegister;
  $("pinHint").textContent = isRegister ? "PIN'in bu cihazda hatırlanır." : "Kayıtlı adını ve 4 haneli PIN'ini kullan.";
  $("authSubmit").innerHTML = isRegister ? "Hesap oluştur <span>→</span>" : "Giriş yap <span>→</span>";
  $("rememberRow").hidden = isRegister;
  $("rememberMe").checked = isRegister ? true : state.rememberMe;
  $("pinRecoveryButton").hidden = isRegister;
  $("pinRecoveryBox").hidden = true;
  $("pinRecoveryMessage").hidden = true;
  $("pinRecoveryMessage").textContent = "";
  document.querySelectorAll(".auth-tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.mode === mode));
  $("formError").textContent = "";
}

function openAuth(mode = state.users.length ? "login" : "register", canClose = false) {
  switchMode(mode);
  $("modalClose").hidden = !canClose;
  $("authModal").hidden = false;
  setTimeout(() => $(mode === "register" ? "fullName" : "pin")?.focus(), 50);
}

function closeAuth() {
  if (currentUser()) $("authModal").hidden = true;
}

async function findRemoteDuplicate(field, value) {
  if (!state.firebaseReady || !value) return null;
  const { collection, query, where, getDocs } = state.firestore;
  const result = await getDocs(query(collection(state.db, "teams", TEAM_ID, "users"), where(field, "==", value)));
  const item = result.docs[0];
  return item ? { id: item.id, ...item.data() } : null;
}

async function findRemoteUsersByName(nameKey) {
  if (!state.firebaseReady || !nameKey) return [];
  const { collection, getDocs } = state.firestore;
  const result = await getDocs(collection(state.db, "teams", TEAM_ID, "users"));
  const matches = result.docs.map((item) => ({ id: item.id, ...item.data() })).filter((user) => normalizedProfileName(user) === nameKey);
  matches.sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));
  return matches;
}

async function findRemoteUserByName(nameKey) {
  return (await findRemoteUsersByName(nameKey))[0] || null;
}

function profileData(user) {
  return {
    name: user.name,
    nameKey: normalizeName(user.nameKey || user.name),
    deviceId: user.deviceId || "",
    department: user.department,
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

function completeUserLogin(user, greetingText) {
  state.deletedUserIds.delete(user.id);
  state.pendingUserDeletes.delete(user.id);
  const index = state.users.findIndex((item) => item.id === user.id);
  if (index < 0) state.users.push(user);
  else state.users[index] = user;
  state.currentUserId = user.id;
  state.rememberMe = state.authMode === "register" ? true : ($("rememberMe")?.checked ?? true);
  state.deviceOwnerId = state.deviceOwnerId || user.id;
  const session = startMemberSession(user, Date.now());
  state.activeSessionId = session.id;
  state.qrEntryPending = false;
  state.qrResultMessage = hasValidWorkshopQrParam()
    ? "QR ile atölyeye giriş yapıldı, süre sayılıyor."
    : "Atölyeye giriş yapıldı, süre sayılıyor.";
  saveLocal();
  void saveSession(session);
  toast(greetingText);
  $("authModal").hidden = true;
  $("authForm").reset();
  if ($("rememberMe")) $("rememberMe").checked = state.rememberMe;
  render();
  restartRenderTimer();
  void checkActiveWorkshopLocation().catch((error) => console.error("Location check failed:", error));
}

function useExistingUser(user) {
  completeUserLogin(user, `Tekrar hoş geldin, ${user.name.split(" ")[0]}!`);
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
    if (index < 0) state.users.push(user);
    else state.users[index] = user;
    if (!state.deviceOwnerId) state.deviceOwnerId = user.id;
    saveLocal();
    const savedToCloud = await saveUser(user);
    $("pinRecoveryMessage").textContent =
      savedToCloud === false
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
  try {
    const pinHash = await hashPin(pin);
    if (state.authMode === "register") {
      const name = cleanDisplayName($("fullName").value);
      const nameKey = normalizeName(name);
      const department = $("department").value;
      if (name.length < 3) {
        errorEl.textContent = "Lütfen adını ve soyadını yaz.";
        return;
      }
      if (!DEPARTMENTS.includes(department)) {
        errorEl.textContent = "Lütfen geçerli bir birim seç.";
        return;
      }
      if (!state.firebaseReady) {
        errorEl.textContent = "Yeni hesap Firestore'a kaydedilemedi. İnternet bağlantısını kontrol edip yeniden dene.";
        return;
      }
      const duplicate = state.users.find((user) => normalizedProfileName(user) === nameKey);
      if (duplicate) {
        if (duplicate.pinHash && duplicate.pinHash === pinHash) {
          useExistingUser(duplicate);
          return;
        }
        errorEl.textContent = "Bu isim zaten kayıtlı. İkinci hesap açamazsın; giriş yap veya PIN'ini yenile.";
        switchMode("login");
        $("fullName").value = duplicate.name;
        return;
      }
      if (state.deviceOwnerId) {
        errorEl.textContent = "Bu cihazda zaten bir profil kayıtlı. Yeni profil açamazsın; giriş yap sekmesinden mevcut hesabını aç.";
        return;
      }
      if (state.firebaseReady) {
        const [remoteNameMatches, remoteDeviceMatch] = await Promise.all([
          findRemoteUsersByName(nameKey),
          findRemoteDuplicate("deviceId", state.deviceId)
        ]);
        if (remoteNameMatches.length) {
          const remoteNameMatch = remoteNameMatches.find((user) => user.pinHash === pinHash) || remoteNameMatches[0];
          if (remoteNameMatch.pinHash && remoteNameMatch.pinHash === pinHash) {
            useExistingUser(remoteNameMatch);
            return;
          }
          errorEl.textContent = "Bu ad zaten kayıtlı. İkinci hesap açamazsın; giriş yap veya PIN'ini yenile.";
          switchMode("login");
          $("fullName").value = remoteNameMatch.name;
          return;
        }
        if (remoteDeviceMatch) {
          errorEl.textContent = "Bu cihazda zaten bir profil kayıtlı. Yeni profil açamazsın; mevcut hesabınla giriş yap.";
          return;
        }
      }
      const user = {
        id: stableUserDocumentId(nameKey),
        name,
        nameKey,
        deviceId: state.deviceId,
        department,
        pinHash,
        createdAt: new Date().toISOString()
      };
      const creation = await createUserIfAbsent(user);
      if (!creation.created) {
        const existing = creation.user;
        if (existing.pinHash && existing.pinHash === pinHash) {
          useExistingUser(existing);
          return;
        }
        errorEl.textContent = "Bu ad için hesap zaten oluşturuldu. Yeni belge açılmadı; Giriş yap veya PIN'imi Unuttum seçeneğini kullan.";
        switchMode("login");
        $("fullName").value = existing.name || name;
        return;
      }
      completeUserLogin(user, `Hoş geldin, ${name.split(" ")[0]}!`);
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
      completeUserLogin(account, `Tekrar hoş geldin, ${account.name.split(" ")[0]}!`);
    }
  } catch (error) {
    console.error(error);
    errorEl.textContent =
      state.authMode === "register"
        ? "Kayıt Firestore'a yazılamadı. İnternet bağlantısını kontrol et; hesap oluşturulmadı, yeniden deneyebilirsin."
        : "Giriş doğrulanamadı. Bağlantını kontrol edip yeniden dene.";
  } finally {
    button.disabled = false;
  }
}

function distanceMeters(lat1, lon1, lat2, lon2) {
  const rad = (n) => (n * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function setWorkshopLocation() {
  const user = currentUser();
  if (!canManageWorkshopLocation(user)) {
    toast("Atölye konumunu yalnızca Esma güncelleyebilir.", true);
    return;
  }
  if (!navigator.geolocation) {
    toast("Bu tarayıcı konum bilgisini desteklemiyor.", true);
    return;
  }
  const button = $("setLocationButton");
  button.disabled = true;
  button.textContent = "Konum alınıyor…";
  navigator.geolocation.getCurrentPosition(
    (position) => {
      if (state.currentUserId !== user.id || !canManageWorkshopLocation()) {
        button.disabled = false;
        render();
        return;
      }
      saveLocation({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: Math.round(position.coords.accuracy),
        updatedAt: new Date().toISOString()
      });
      button.disabled = false;
    },
    (error) => {
      button.disabled = false;
      button.textContent = "Şu Anki Konumumu Atölye Olarak Ayarla";
      const message =
        error.code === error.PERMISSION_DENIED
          ? "Konum izni verilmedi. Tarayıcı ayarlarından konum iznini aç."
          : "GPS konumu alınamadı. HTTPS bağlantısı ve cihaz konumunu kontrol et.";
      toast(message, true);
    },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
  );
}

function getDevicePosition() {
  return new Promise((resolve, reject) => {
    try {
      if (!navigator.geolocation) {
        reject(new Error("Bu cihaz konum bilgisini desteklemiyor."));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        resolve,
        (error) =>
          reject(
            new Error(
              error?.code === 1
                ? "Konum izni verilmedi. Tarayıcı ayarlarından izin verebilirsin."
                : "GPS konumu alınamadı. Konum servisini kontrol et."
            )
          ),
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
      );
    } catch (error) {
      reject(error);
    }
  });
}

function workshopDistance(position) {
  if (!state.location || !Number.isFinite(Number(state.location.latitude)) || !Number.isFinite(Number(state.location.longitude))) {
    return Infinity;
  }
  return distanceMeters(
    position.coords.latitude,
    position.coords.longitude,
    Number(state.location.latitude),
    Number(state.location.longitude)
  );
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

function startMemberSession(user, startedAt = Date.now()) {
  const now = Number.isFinite(Number(startedAt)) ? Number(startedAt) : Date.now();
  const sessionId = memberSessionId(user.id);
  state.deletedSessionIds.delete(sessionId);
  state.pendingSessionDeletes.delete(sessionId);
  const hadExistingSummary = state.sessions.some((item) => item.id === sessionId);
  closeActiveSessionsNow(user, now)
    .filter((stale) => stale.id !== sessionId)
    .forEach((stale) => {
      void saveSession(stale);
    });
  let session = state.sessions.find((item) => item.id === sessionId);
  if (!session) {
    session = {
      id: sessionId,
      userId: user.id,
      recordType: "member-summary",
      totalMs: 0,
      dailyTotals: {},
      needsTotalsMerge: !hadExistingSummary && !state.sessionsSnapshotReady
    };
  } else {
    state.sessions = state.sessions.filter((item) => item.id !== sessionId);
  }
  Object.assign(session, {
    id: sessionId,
    userId: user.id,
    recordType: "member-summary",
    totalMs: Math.max(0, Number(session.totalMs) || 0),
    dailyTotals: { ...(session.dailyTotals || {}) },
    startedAt: now,
    startTime: now,
    sessionStartTime: now,
    sessionDate: localDateKey(new Date(now)),
    endedAt: null,
    activeSession: true,
    isInside: true
  });
  state.sessions.unshift(session);
  state.activeSessionId = session.id;
  state.pendingSessionWrites.add(session.id);
  return session;
}

function closeActiveSessionsNow(user, endedAt = Date.now()) {
  const sessions = user ? activeSessionsFor(user.id) : [];
  sessions.forEach((session) => {
    const startedAt = sessionStartMs(session);
    const safeStart = Number.isFinite(startedAt) ? startedAt : endedAt;
    const elapsed = Math.max(0, endedAt - safeStart);
    if (isMemberSummary(session)) {
      session.totalMs = Math.max(0, Number(session.totalMs) || 0) + elapsed;
      session.dailyTotals = { ...(session.dailyTotals || {}) };
      addElapsedByLocalDay(session.dailyTotals, safeStart, Math.max(endedAt, safeStart + elapsed));
      if (session.needsTotalsMerge) {
        session.unmergedLocalMs = Math.max(0, Number(session.unmergedLocalMs) || 0) + elapsed;
        session.unmergedDailyTotals = { ...(session.unmergedDailyTotals || {}) };
        addElapsedByLocalDay(session.unmergedDailyTotals, safeStart, Math.max(endedAt, safeStart + elapsed));
      }
    }
    session.endedAt = Math.max(endedAt, safeStart);
    session.sessionStartTime = null;
    session.activeSession = false;
    session.isInside = false;
    state.pendingSessionWrites.add(session.id);
  });
  if (sessions.length) {
    state.activeSessionId = null;
    state.outsideLocationSamples = 0;
  }
  return sessions;
}

async function syncClosedSessions(closedSessions, reason) {
  const results = await Promise.all(closedSessions.map((session) => saveSession(session)));
  const failed = results.some((result) => result !== true);
  toast(
    failed ? "Oturum kapandı; süre cihazda korundu ve Firestore eşitlemesi denenecek." : reason,
    failed
  );
  return !failed;
}

async function leaveWorkshopNow() {
  const user = currentUser();
  if (!user || state.checkBusy) return;
  const openSession = activeSessionFor(user.id);
  if (!openSession) {
    toast("Zaten aktif bir atölye oturumun yok.");
    render();
    return;
  }
  state.checkBusy = true;
  try {
    const closedSessions = closeActiveSessionsNow(user, Date.now());
    state.activeSessionId = null;
    state.qrResultMessage = "Atölyeden ayrıldın, süren kaydedildi.";
    saveLocal();
    render();
    toast("Atölyeden ayrıldın. Çalışma süren kaydedildi.");
    await Promise.all(closedSessions.map((session) => saveSession(session)));
  } finally {
    state.checkBusy = false;
    render();
  }
}

async function checkActiveWorkshopLocation() {
  if (!KONUM_KONTROLU_AKTIF || state.locationCheckBusy || !currentUser()) return;
  const session = activeSession();
  if (!session) return;
  if (!state.location || !Number.isFinite(Number(state.location.latitude)) || !Number.isFinite(Number(state.location.longitude))) {
    return;
  }
  if (Date.now() - state.lastLocationCheckAt < 10000) return;
  state.locationCheckBusy = true;
  try {
    const position = await getDevicePosition();
    const distance = workshopDistance(position);
    const accuracy = Math.max(0, Number(position.coords.accuracy) || 0);
    state.lastLocationCheckAt = Date.now();
    state.outsideLocationSamples = distance - accuracy > MAX_MESAFE_METRE ? state.outsideLocationSamples + 1 : 0;
  } catch (error) {
    if (Date.now() - state.lastLocationErrorAt > 60000) {
      state.lastLocationErrorAt = Date.now();
      toast(`${error?.message || "Konum alınamadı."} Oturum açık kalacak.`, true);
    }
  } finally {
    state.locationCheckBusy = false;
  }
}

function signOut() {
  const closedSessions = closeActiveSessionsNow(currentUser(), Date.now());
  state.currentUserId = null;
  state.activeSessionId = null;
  state.qrEntryPending = false;
  state.qrActionCompleted = false;
  state.qrResultMessage = "";
  state.outsideLocationSamples = 0;
  state.authMode = state.users.length ? "login" : "register";
  saveLocal();
  render();
  openAuth(state.authMode);
  if (closedSessions.length) {
    void syncClosedSessions(closedSessions, "Hesaptan çıkış yapıldı; atölye oturumu kapatıldı ve süre kaydedildi.").catch(
      (error) => console.error("Çıkış oturumu eşitlenemedi:", error)
    );
  } else {
    toast("Hesaptan çıkış yapıldı.");
  }
}

function renderActive() {
  const active = uniqueUsers()
    .filter((user) => state.departmentFilter === "Tümü" || user.department === state.departmentFilter)
    .map((user) => activeSessionFor(user.id))
    .filter(Boolean)
    .sort((a, b) => sessionStartMs(a) - sessionStartMs(b));
  $("activeCount").textContent = String(active.length);
  $("activeCountLabel").textContent = `${active.length} KİŞİ`;
  if (!active.length) {
    const message =
      state.departmentFilter === "Tümü"
        ? "Şimdilik atölyede kimse yok"
        : `${state.departmentFilter} biriminden şu an atölyede kimse yok`;
    $("activeList").innerHTML = `<div class="empty-state"><span class="empty-icon">⌁</span><strong>${esc(message)}</strong><p>İlk giriş yapan sen olabilirsin.</p></div>`;
    return;
  }
  $("activeList").innerHTML = active
    .map((session) => {
      const user = state.users.find((person) => person.id === session.userId);
      if (!user) return "";
      return `<div class="member-row"><div class="member-identity"><span class="member-avatar">${esc(initials(user.name))}</span><span><span class="member-name">${esc(user.name)}</span><span class="member-dept">${esc(user.department)}</span></span></div><span class="entry-time">Giriş ${formatTime(session.startedAt)}</span><span class="elapsed-pill">${clockDuration(sessionClockMs(session))}</span></div>`;
    })
    .join("");
}

function renderRanking(now) {
  const filteredUsers = uniqueUsers().filter((user) => state.departmentFilter === "Tümü" || user.department === state.departmentFilter);
  const totals = filteredUsers
    .map((user) => ({ user, total: totalMs(user.id, now) }))
    .filter(({ total }) => total > 0)
    .sort((a, b) => b.total - a.total || a.user.name.localeCompare(b.user.name, "tr"));
  $("rankingDescription").textContent =
    state.departmentFilter === "Tümü" ? "Toplam atölye süresine göre" : `${state.departmentFilter} birimi · toplam atölye süresi`;
  if (!totals.length) {
    $("rankingList").innerHTML = `<div class="empty-state"><span class="empty-icon">✳</span><strong>${filteredUsers.length ? "Henüz çalışma süresi yok" : state.departmentFilter === "Tümü" ? "Henüz takım üyesi yok" : `${esc(state.departmentFilter)} biriminde üye yok`}</strong><p>Çalışma süresi oluştuğunda üyeler burada sıralanır.</p></div>`;
    return;
  }
  $("rankingList").innerHTML = totals
    .map(
      ({ user, total }, index) =>
        `<div class="rank-row"><span class="rank-position">${index + 1}</span><div class="member-identity"><span class="member-avatar">${esc(initials(user.name))}</span><span><span class="member-name">${esc(user.name)}</span><span class="member-dept">${esc(user.department)}</span></span></div><span class="rank-value">${prettyDuration(total)}</span></div>`
    )
    .join("");
}

function renderDepartmentRanking(now) {
  const medals = ["🥇", "🥈", "🥉"];
  const rows = DEPARTMENTS.map((department) => {
    const members = uniqueUsers().filter((user) => user.department === department);
    return {
      department,
      members: members.length,
      total: members.reduce((sum, user) => sum + totalMs(user.id, now), 0)
    };
  }).sort((a, b) => b.total - a.total || a.department.localeCompare(b.department, "tr"));
  $("departmentRankingList").innerHTML = rows
    .map(
      (row, index) =>
        `<button type="button" class="department-rank-row${state.departmentFilter === row.department ? " filtered" : ""}" data-department="${esc(row.department)}" aria-label="${index + 1}. sırada ${esc(row.department)}, ${prettyDuration(row.total)}, ${row.members} üye; kişi sıralamasını filtrele"><span class="department-rank-number">${index + 1}.</span><span class="department-rank-medal" aria-hidden="true">${medals[index] || ""}</span><span class="department-rank-name">${esc(row.department)}</span><strong class="department-rank-time">${prettyDuration(row.total)}</strong><span class="department-rank-members">${row.members} üye</span></button>`
    )
    .join("");
}

function renderDepartmentSummary(now) {
  const medals = ["🥇", "🥈", "🥉"];
  const rows = DEPARTMENTS.map((department) => {
    const members = uniqueUsers().filter((user) => user.department === department);
    const total = members.reduce((sum, user) => sum + totalMs(user.id, now), 0);
    return { department, members: members.length, total };
  }).sort((a, b) => b.total - a.total || a.department.localeCompare(b.department, "tr"));
  $("departmentSummary").innerHTML = rows
    .map((row, index) => {
      const selected = state.departmentFilter === row.department;
      return `<button type="button" class="department-total${selected ? " selected" : ""}" data-department="${esc(row.department)}" aria-pressed="${selected}" aria-label="${index + 1}. sırada ${esc(row.department)}, ${prettyDuration(row.total)}, ${row.members} üye; filtrele"><span class="department-total-rank"><span aria-hidden="true">${medals[index] || ""}</span><b>${index + 1}.</b></span><span class="department-total-name">${esc(row.department)}</span><strong>${prettyDuration(row.total)}</strong><small>${row.members} takım üyesi · filtrele</small></button>`;
    })
    .join("");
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

function renderManagerPanel(now = Date.now()) {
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
  const members = [...state.managerUsers].sort((a, b) =>
    String(a.name || a.nameKey || "").localeCompare(String(b.name || b.nameKey || ""), "tr-TR")
  );
  if (!members.length) {
    list.innerHTML = '<div class="manager-empty">Kayıtlı üye bulunamadı.</div>';
    return;
  }
  list.innerHTML = members
    .map((user) => {
      const isFounder = user.id === state.currentUserId || canManageWorkshopLocation(user);
      const active = activeSessionFor(user.id);
      const displayName = user.name || user.nameKey || "İsimsiz kayıt";
      const closeButton = active
        ? `<button class="manager-action manager-close-action" type="button" data-manager-action="close" data-user-id="${esc(user.id)}">Oturumu Sonlandır</button>`
        : '<span class="manager-inactive-label">Açık oturum yok</span>';
      const deleteButton = isFounder
        ? '<button class="manager-action manager-delete-action" type="button" disabled title="Kurucu hesabı silinemez">Kurucu hesabı korunuyor</button>'
        : `<button class="manager-action manager-delete-action" type="button" data-manager-action="delete" data-user-id="${esc(user.id)}">Kaydı Sil</button>`;
      return `<article class="manager-user-row"><div class="manager-user-identity"><span class="manager-avatar">${esc(initials(displayName))}</span><div><strong>${esc(displayName)}</strong><span>${esc(user.department || "Birim belirtilmemiş")} · Toplam ${esc(prettyDuration(totalMs(user.id, now)))}</span><small>${active ? `Atölyeye giriş: ${esc(formatTime(active.startedAt))}` : "Şu anda aktif oturum yok"}</small></div></div><div class="manager-user-actions">${closeButton}${deleteButton}</div></article>`;
    })
    .join("");
}

async function deleteManagedUser(userId) {
  if (!canManageWorkshopLocation()) {
    toast("Bu işlem yalnızca kurucu tarafından yapılabilir.", true);
    return;
  }
  const user = state.managerUsers?.find((item) => item.id === userId) || state.users.find((item) => item.id === userId);
  if (!user) {
    toast("Üye kaydı bulunamadı; liste yenilendi.", true);
    render();
    return;
  }
  if (user.id === state.currentUserId || canManageWorkshopLocation(user)) {
    toast("Kurucu hesabı silinemez.", true);
    return;
  }
  if (!state.firebaseReady || !state.usersSnapshotReady || !state.sessionsSnapshotReady) {
    toast("Kayıtları Firestore’dan yüklemeyi bekle, sonra yeniden dene.", true);
    return;
  }
  if (!window.confirm(`${user.name} adlı üyenin profilini ve tüm oturum kayıtlarını kalıcı olarak silmek istiyor musun?`)) return;
  const relatedSessions = state.sessions.filter((session) => session.userId === user.id);
  try {
    await state.writeQueue;
    state.pendingUserDeletes.add(user.id);
    state.deletedUserIds.add(user.id);
    state.pendingUserWrites.delete(user.id);
    relatedSessions.forEach((session) => {
      state.pendingSessionDeletes.add(session.id);
      state.deletedSessionIds.add(session.id);
    });
    saveLocal();
    const { deleteDoc, doc, collection, getDocsFromServer } = state.firestore;
    await Promise.all([
      ...relatedSessions.map((session) => deleteDoc(doc(dbCollection("sessions"), session.id))),
      deleteDoc(doc(dbCollection("users"), user.id))
    ]);
    const refreshedUsers = await getDocsFromServer(collection(state.db, "teams", TEAM_ID, "users"));
    if (refreshedUsers.docs.some((profile) => profile.id === user.id)) {
      throw new Error("Silinen profil Firestore listesinden henüz düşmedi.");
    }
    relatedSessions.forEach((session) => {
      state.pendingSessionDeletes.delete(session.id);
      state.deletedSessionIds.add(session.id);
    });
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
  if (!canManageWorkshopLocation()) {
    toast("Bu işlem yalnızca kurucu tarafından yapılabilir.", true);
    return;
  }
  if (!state.firebaseReady || !state.usersSnapshotReady || !state.sessionsSnapshotReady) {
    toast("Kayıtları Firestore’dan yüklemeyi bekle, sonra yeniden dene.", true);
    return;
  }
  const user = state.users.find((item) => item.id === userId);
  if (!user) {
    toast("Üye kaydı bulunamadı; liste yenilendi.", true);
    render();
    return;
  }
  const activeSessions = activeSessionsFor(user.id);
  if (!activeSessions.length) {
    toast("Bu üyenin açık oturumu yok.");
    render();
    return;
  }
  closeActiveSessionsNow(user, Date.now());
  saveLocal();
  render();
  const results = await Promise.all(activeSessions.map((session) => saveSession(session)));
  if (results.some((result) => result === false)) {
    toast("Oturum cihazda kapatıldı; Firestore eşitlemesi yeniden denenecek.", true);
    return;
  }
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
  renderDepartmentSummary(now);
  renderActive();
  renderDepartmentRanking(now);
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
    const elapsedLiveMs = sessionClockMs(session, now);
    activeCard.classList.add("is-active");
    $("statusKicker").textContent = "ATÖLYEDE GEÇEN SÜRE";
    $("statusTitle").textContent = "Atölyedesin, kolay gelsin!";
    $("statusDetail").textContent = `Giriş saatin ${formatTime(session.startedAt)} · Süren canlı olarak sayılıyor`;
    $("timer").innerHTML = clockDuration(elapsedLiveMs).replaceAll(":", "<span>:</span>");
    $("timerCaption").innerHTML = "SAAT&nbsp;&nbsp;&nbsp; DAKİKA&nbsp;&nbsp;&nbsp; SANİYE";
    $("lastAction").textContent = `Giriş: ${formatTime(session.startedAt)}`;
    $("todayTime").textContent = prettyDuration(elapsedLiveMs);
  } else {
    activeCard.classList.remove("is-active");
    $("statusKicker").textContent = "ATÖLYE DURUMUN";
    $("statusTitle").textContent = user ? "Şu an atölyede değilsin" : "Henüz giriş yapmadın";
    $("statusDetail").textContent = user ? "Hazır olduğunda giriş yaparak süreni başlat." : "Hazır olduğunda giriş yaparak süreni başlat.";
    $("timer").innerHTML = "00<span>:</span>00<span>:</span>00";
    $("timerCaption").innerHTML = "SAAT&nbsp;&nbsp;&nbsp; DAKİKA&nbsp;&nbsp;&nbsp; SANİYE";
    $("lastAction").textContent = user ? "Bugünkü çalışmanı takip et" : "Giriş yapmak için dokun";
    $("todayTime").textContent = prettyDuration(0);
  }

  const total = user ? totalMs(user.id, now) : 0;
  $("totalTime").textContent = prettyDuration(total);
  $("todayDate").textContent = new Intl.DateTimeFormat("tr-TR", { weekday: "long", day: "numeric", month: "long" }).format(
    new Date()
  );
  $("locationText").textContent = state.location
    ? `Kayıtlı · ±${Number(state.location.accuracy || 0)} m GPS doğruluğu`
    : "Önce atölye GPS konumunu ayarla";
  $("locationState").textContent = state.location ? `${MAX_MESAFE_METRE} M SINIR` : "KONUM GEREKLİ";
  $("setLocationButton").hidden = !canManageWorkshopLocation(user);
  $("setLocationButton").disabled = !canManageWorkshopLocation(user);
  $("setLocationButton").textContent = state.location ? "Atölye Konumunu Güncelle" : "Şu Anki Konumumu Atölye Olarak Ayarla";

  $("accountSignOut").hidden = !user;
  let leaveBtn = $("leaveWorkshopBtn");
  if (!leaveBtn && $("accountSignOut")?.parentElement) {
    leaveBtn = document.createElement("button");
    leaveBtn.id = "leaveWorkshopBtn";
    leaveBtn.type = "button";
    leaveBtn.textContent = "Atölyeden Ayrıl";
    leaveBtn.style.cssText =
      "margin-left:8px;padding:6px 12px;border-radius:8px;border:none;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;";
    leaveBtn.addEventListener("click", () => {
      void leaveWorkshopNow();
    });
    $("accountSignOut").parentElement.appendChild(leaveBtn);
  }
  if (leaveBtn) {
    leaveBtn.hidden = !user || !isCheckedIn;
    leaveBtn.disabled = state.checkBusy;
  }

  renderDepartmentSummary(now);
  renderActive();
  renderDepartmentRanking(now);
  renderRanking(now);
  renderManagerPanel(now);
}

function setTheme(theme) {
  document.body.classList.toggle("light", theme === "light");
  $("themeIcon").textContent = theme === "light" ? "☼" : "☾";
  localStorage.setItem("hicazTheme", theme);
}

function setTab(panelId) {
  for (const button of document.querySelectorAll(".tab")) {
    const selected = button.dataset.tab === panelId;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-selected", String(selected));
  }
  $("activePanel").hidden = panelId !== "activePanel";
  $("rankingPanel").hidden = panelId !== "rankingPanel";
}

function setRankingView(view) {
  const people = view === "people";
  $("departmentRankView").hidden = people;
  $("peopleRankView").hidden = !people;
  $("departmentRankTab").classList.toggle("active", !people);
  $("departmentRankTab").setAttribute("aria-selected", String(!people));
  $("peopleRankTab").classList.toggle("active", people);
  $("peopleRankTab").setAttribute("aria-selected", String(people));
}

function restartRenderTimer() {
  clearInterval(state.timerHandle);
  state.timerHandle = setInterval(render, 500);
}

function boot() {
  readLocal();
  state.locationReady = Boolean(state.location);
  const prefersLight = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: light)").matches;
  setTheme(localStorage.getItem("hicazTheme") || (prefersLight ? "light" : "dark"));
  $("authForm").addEventListener("submit", handleAuth);
  $("themeToggle").addEventListener("click", () => setTheme(document.body.classList.contains("light") ? "dark" : "light"));
  $("modalClose").addEventListener("click", closeAuth);
  document.querySelectorAll(".auth-tab").forEach((tab) => tab.addEventListener("click", () => switchMode(tab.dataset.mode)));
  document.querySelectorAll(".tab").forEach((tab) => tab.addEventListener("click", () => setTab(tab.dataset.tab)));
  document.querySelectorAll(".ranking-switch-button").forEach((button) => button.addEventListener("click", () => setRankingView(button.dataset.rankingView)));
  $("departmentRankingList").addEventListener("click", (event) => {
    const row = event.target.closest(".department-rank-row");
    if (row) {
      setDepartmentFilter(row.dataset.department);
      setRankingView("people");
    }
  });
  document.querySelectorAll(".department-filter").forEach((button) =>
    button.addEventListener("click", () => setDepartmentFilter(button.dataset.department))
  );
  $("departmentSummary").addEventListener("click", (event) => {
    const card = event.target.closest(".department-total");
    if (card) setDepartmentFilter(card.dataset.department);
  });
  $("profileButton").addEventListener("click", () => openAuth(state.users.length ? "login" : "register", true));
  $("accountSignOut").addEventListener("click", () => {
    $("managerPanel").hidden = true;
    signOut();
  });
  $("managerUserList").addEventListener("click", (event) => {
    const button = event.target.closest("[data-manager-action]");
    if (!button || button.disabled) return;
    const { managerAction, userId } = button.dataset;
    button.disabled = true;
    const action =
      managerAction === "refresh"
        ? refreshManagerUsers(true)
        : managerAction === "delete"
          ? deleteManagedUser(userId)
          : managerAction === "close"
            ? terminateManagedSessions(userId)
            : Promise.resolve();
    action.finally(() => {
      if (button.isConnected) button.disabled = false;
    });
  });
  $("setLocationButton").addEventListener("click", setWorkshopLocation);
  $("pinRecoveryButton").addEventListener("click", () => {
    $("pinRecoveryBox").hidden = false;
    $("resetName").focus();
  });
  $("resetPinSubmit").addEventListener("click", resetPin);
  $("fullName").addEventListener("input", (event) => {
    if (state.authMode === "login") event.currentTarget.value = event.currentTarget.value.slice(0, 60);
  });
  $("pin").addEventListener("input", (event) => {
    event.currentTarget.value = event.currentTarget.value.replace(/\D/g, "").slice(0, 4);
  });
  $("resetPin").addEventListener("input", (event) => {
    event.currentTarget.value = event.currentTarget.value.replace(/\D/g, "").slice(0, 4);
  });
  $("todayDate").textContent = new Intl.DateTimeFormat("tr-TR", { weekday: "long", day: "numeric", month: "long" }).format(
    new Date()
  );

  const qrFromUrl = hasValidWorkshopQrParam();
  state.qrEntryPending = qrFromUrl;
  const cached = currentUser();
  if (!cached) {
    openAuth(state.users.length ? "login" : "register");
  } else {
    $("authModal").hidden = true;
    if (qrFromUrl) {
      const freshSession = startMemberSession(cached, Date.now());
      state.activeSessionId = freshSession.id;
      state.qrEntryPending = false;
      state.qrResultMessage = "QR ile atölyeye giriş yapıldı, süre sayılıyor.";
      saveLocal();
      void saveSession(freshSession);
    } else {
      activeSession();
    }
  }

  render();
  restartRenderTimer();
  const safeLocationCheck = () => {
    void checkActiveWorkshopLocation().catch((error) => console.error("Konum kontrolü tamamlanamadı:", error));
  };
  state.locationMonitorHandle = setInterval(safeLocationCheck, LOCATION_CHECK_INTERVAL_MS);
  document.addEventListener("visibilitychange", () => {
    try {
      if (document.visibilityState === "visible") safeLocationCheck();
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
  if (cached) {
    safeLocationCheck();
  }
  connectFirebase();
}

try {
  boot();
} catch (error) {
  console.error("App startup failed:", error);
}