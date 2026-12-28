/**
 * localBackend.js
 * Standalone browser-persisted + Firebase Realtime Database synced backend adapter
 * activated automatically on static hosting (e.g., Firebase Hosting Spark free tier)
 * when no Python FastAPI backend is attached.
 * Uses localMlEngine.js for exact Scikit-Learn Logistic Regression inference and recommendations.
 */

import { MODEL_BENCHMARK_INFO, predictLocalBurnout } from "./localMlEngine.js";

const DB_KEY = "mindpulse_standalone_db_v3";
const PENDING_PATCH_KEY = "mindpulse_cloud_pending_patch_v1";
const RTDB_BASE = "https://burnout-747cc-default-rtdb.firebaseio.com/mindpulse_v1";
const ADMIN_USER_ID = 1;
const EPOCH_OFFSET_MS = 1700000000000;
const READ_CACHE_TTL_MS = 1500;

const ASC_COLLECTIONS = ["users", "students", "surveys", "messages", "auditLogs"];
const DESC_COLLECTIONS = [
  "alerts",
  "wellbeingCheckins",
  "wellbeingReports",
  "supportRequests",
  "announcements",
  "followups",
  "notifications",
  "communications",
  "assignmentRequests",
  "assignmentHistory",
  "liveEvents",
];
const ALL_COLLECTIONS = [...ASC_COLLECTIONS, ...DESC_COLLECTIONS];

let _lastGeneratedId = 1000;
let _cachedRemoteState = null;
let _cachedRemoteAt = 0;
let _inFlightFetchPromise = null;

function nowIso(offsetDays = 0) {
  return new Date(Date.now() + offsetDays * 86400000).toISOString();
}

// Pure-JS SHA-256 so password hashes match identically across HTTPS, localhost, mobile, and laptop
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Hex(str) {
  const bytes = new TextEncoder().encode(String(str ?? ""));
  const bitLen = bytes.length * 8;
  const withOne = bytes.length + 1;
  const padLen = (64 - ((withOne + 8) % 64)) % 64;
  const buf = new Uint8Array(withOne + padLen + 8);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(buf.length - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(buf.length - 4, bitLen >>> 0, false);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const W = new Uint32Array(64);

  for (let i = 0; i < buf.length; i += 64) {
    for (let t = 0; t < 16; t++) W[t] = view.getUint32(i + t * 4, false);
    for (let t = 16; t < 64; t++) {
      const s0 = ((W[t - 15] >>> 7) | (W[t - 15] << 25)) ^ ((W[t - 15] >>> 18) | (W[t - 15] << 14)) ^ (W[t - 15] >>> 3);
      const s1 = ((W[t - 2] >>> 17) | (W[t - 2] << 15)) ^ ((W[t - 2] >>> 19) | (W[t - 2] << 13)) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[t] + W[t]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H).map((x) => x.toString(16).padStart(8, "0")).join("");
}

function generateSalt() {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function hashPasswordWithSalt(salt, password) {
  return `sha256_v1:${sha256Hex(`mindpulse_pw:${String(salt || "")}:${String(password ?? "")}`)}`;
}

function setUserPassword(user, password) {
  if (!user.pw_salt) user.pw_salt = generateSalt();
  user.password_hash = hashPasswordWithSalt(user.pw_salt, password);
  delete user.password;
}

function verifyUserPassword(user, candidatePassword) {
  const pwd = String(candidatePassword ?? "");
  if (user.password_hash && user.pw_salt) {
    if (hashPasswordWithSalt(user.pw_salt, pwd) === user.password_hash) return true;
  }
  if (typeof user.password === "string" && user.password === pwd) {
    return true;
  }
  return false;
}

function createEmptyDatabase() {
  return {
    nextId: 1000,
    users: [],
    students: [],
    surveys: [],
    alerts: [],
    wellbeingCheckins: [],
    wellbeingReports: [],
    supportRequests: [],
    messages: [],
    flaggedThreads: {},
    announcements: [],
    followups: [],
    notifications: [],
    communications: [],
    assignmentRequests: [],
    assignmentHistory: [],
    liveEvents: [],
    auditLogs: [],
  };
}

function nextId(db) {
  const candidate = Math.max(1000, Date.now() - EPOCH_OFFSET_MS) * 1000 + Math.floor(Math.random() * 1000);
  const id = Math.max(_lastGeneratedId + 1, (db?.nextId || 1000) + 1, candidate);
  _lastGeneratedId = id;
  if (db) db.nextId = id;
  return id;
}

function ensureStaticAdmin(db) {
  const existingAdmins = db.users.filter((u) => (u.email || "").trim().toLowerCase() === "admin");
  let adminUser = existingAdmins.find((u) => u.id === ADMIN_USER_ID) || existingAdmins[0] || null;
  let changed = false;

  if (!adminUser) {
    adminUser = {
      id: ADMIN_USER_ID,
      name: "System Administrator",
      email: "admin",
      pw_salt: "admin_static_salt_v1",
      password_hash: hashPasswordWithSalt("admin_static_salt_v1", "admin1234"),
      role: "admin",
      student_id: null,
      last_login_at: null,
      created_at: nowIso(),
    };
    db.users.unshift(adminUser);
    changed = true;
  } else {
    if (adminUser.id !== ADMIN_USER_ID && !db.users.some((u) => u.id === ADMIN_USER_ID)) {
      adminUser.id = ADMIN_USER_ID;
      changed = true;
    }
    if (adminUser.password === "admin" || (!adminUser.password_hash && !adminUser.password)) {
      adminUser.pw_salt = adminUser.pw_salt || "admin_static_salt_v1";
      adminUser.password_hash = hashPasswordWithSalt(adminUser.pw_salt, "admin1234");
      delete adminUser.password;
      changed = true;
    } else if (adminUser.password && !adminUser.password_hash) {
      setUserPassword(adminUser, adminUser.password);
      changed = true;
    }
    if (adminUser.role !== "admin") {
      adminUser.role = "admin";
      changed = true;
    }
  }

  // Ensure canonical admin has no stray plaintext duplicate records
  if (existingAdmins.length > 1) {
    db.users = db.users.filter((u) => u === adminUser || (u.email || "").trim().toLowerCase() !== "admin");
    changed = true;
  }

  if (changed) saveDb(db);
  return adminUser;
}

function loadLocalDbRaw() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore invalid local storage
  }
  return null;
}

function serializeCleanLocalDb(db) {
  const clone = createEmptyDatabase();
  clone.nextId = db.nextId || 1000;
  clone._cloudSynced = Boolean(db._cloudSynced);
  ALL_COLLECTIONS.forEach((col) => {
    clone[col] = (db[col] || []).map((item) => {
      if (col === "users") {
        const copy = { ...item };
        if (!copy.password_hash && typeof copy.password === "string") {
          setUserPassword(copy, copy.password);
        }
        delete copy.password;
        return copy;
      }
      return item;
    });
  });
  clone.flaggedThreads = { ...(db.flaggedThreads || {}) };
  return clone;
}

function writeLocalDbCache(db) {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(serializeCleanLocalDb(db)));
  } catch {
    // ignore storage quota issues
  }
}

function saveDb(db) {
  db._dirty = true;
  writeLocalDbCache(db);
}

function entriesFromNode(node) {
  if (!node) return [];
  const vals = Array.isArray(node) ? node : Object.values(node);
  return vals.filter((x) => x && typeof x === "object");
}

function sortByTimestamp(items, ascending = true) {
  return items.slice().sort((a, b) => {
    const ta = a.created_at ? Date.parse(a.created_at) : 0;
    const tb = b.created_at ? Date.parse(b.created_at) : 0;
    if (ta && tb && ta !== tb) return ascending ? ta - tb : tb - ta;
    return ascending ? (a.id || 0) - (b.id || 0) : (b.id || 0) - (a.id || 0);
  });
}

function sanitizeRecordForCloud(col, item) {
  if (!item || typeof item !== "object") return item;
  if (col !== "users") return item;
  const clean = { ...item };
  if (!clean.password_hash && typeof clean.password === "string") {
    setUserPassword(clean, clean.password);
  }
  delete clean.password;
  return clean;
}

function hydrateFromRemoteNode(raw) {
  const db = createEmptyDatabase();
  if (!raw || typeof raw !== "object") return db;

  ASC_COLLECTIONS.forEach((col) => {
    const seen = new Set();
    const list = [];
    entriesFromNode(raw[col]).forEach((item) => {
      if (item.id && !seen.has(item.id)) {
        seen.add(item.id);
        list.push(sanitizeRecordForCloud(col, item));
      }
    });
    db[col] = sortByTimestamp(list, true);
  });

  DESC_COLLECTIONS.forEach((col) => {
    const seen = new Set();
    const list = [];
    entriesFromNode(raw[col]).forEach((item) => {
      if (item.id && !seen.has(item.id)) {
        seen.add(item.id);
        list.push(item);
      }
    });
    db[col] = sortByTimestamp(list, false);
  });

  if (raw.flaggedThreads && typeof raw.flaggedThreads === "object") {
    Object.entries(raw.flaggedThreads).forEach(([k, v]) => {
      const cleanKey = k.startsWith("k_") ? k.slice(2) : k;
      if (v !== null && v !== undefined) db.flaggedThreads[cleanKey] = Boolean(v);
    });
  }

  db._cloudSynced = true;
  return db;
}

function buildSnapshotMap(db) {
  const map = new Map();
  ALL_COLLECTIONS.forEach((col) => {
    (db[col] || []).forEach((item) => {
      if (item && item.id !== undefined && item.id !== null) {
        map.set(`${col}/k_${item.id}`, JSON.stringify(sanitizeRecordForCloud(col, item)));
      }
    });
  });
  Object.entries(db.flaggedThreads || {}).forEach(([sid, val]) => {
    map.set(`flaggedThreads/k_${sid}`, JSON.stringify(Boolean(val)));
  });
  return map;
}

function applyPendingPatchesToDb(db, pendingPatch) {
  if (!pendingPatch || typeof pendingPatch !== "object") return;
  Object.entries(pendingPatch).forEach(([pathKey, val]) => {
    const parts = pathKey.split("/");
    if (parts.length !== 2) return;
    const [col, rawKey] = parts;
    const cleanIdStr = rawKey.startsWith("k_") ? rawKey.slice(2) : rawKey;
    if (col === "flaggedThreads") {
      db.flaggedThreads[cleanIdStr] = Boolean(val);
      return;
    }
    if (!ALL_COLLECTIONS.includes(col) || !val || typeof val !== "object") return;
    const idVal = Number(val.id || cleanIdStr);
    const list = db[col] || [];
    const idx = list.findIndex((x) => x.id === idVal);
    if (idx >= 0) list[idx] = val;
    else if (ASC_COLLECTIONS.includes(col)) list.push(val);
    else list.unshift(val);
  });
}

function mergeLegacyLocalIntoRemote(localDb, targetDb) {
  if (!localDb || localDb._cloudSynced) return false;
  let merged = false;

  const existingEmails = new Set(targetDb.users.map((u) => (u.email || "").trim().toLowerCase()));
  const existingUserIds = new Set(targetDb.users.map((u) => u.id));
  const existingStudentIds = new Set(targetDb.students.map((s) => s.id));
  const userIdMap = new Map();
  const studentIdMap = new Map();

  (localDb.users || []).forEach((u) => {
    const emailLower = (u.email || "").trim().toLowerCase();
    if (!emailLower || emailLower === "admin" || existingEmails.has(emailLower)) return;

    const newUid = u.id >= 1000 && !existingUserIds.has(u.id) ? u.id : nextId(targetDb);
    userIdMap.set(u.id, newUid);
    existingUserIds.add(newUid);
    existingEmails.add(emailLower);

    const copyUser = { ...u, id: newUid, email: emailLower };
    if (!copyUser.password_hash && typeof copyUser.password === "string") {
      setUserPassword(copyUser, copyUser.password);
    }
    delete copyUser.password;

    if (u.student_id) {
      const stu = (localDb.students || []).find((s) => s.id === u.student_id);
      if (stu) {
        const newSid = stu.id >= 1000 && !existingStudentIds.has(stu.id) ? stu.id : nextId(targetDb);
        studentIdMap.set(stu.id, newSid);
        existingStudentIds.add(newSid);
        copyUser.student_id = newSid;
        targetDb.students.push({ ...stu, id: newSid, user_id: newUid, email: emailLower });
      }
    }

    targetDb.users.push(copyUser);
    merged = true;
  });

  if (!merged) return false;

  // Remap any assigned counselor IDs on migrated students once all legacy users are mapped
  studentIdMap.forEach((newSid) => {
    const stu = targetDb.students.find((s) => s.id === newSid);
    if (stu && stu.assigned_counselor_id && userIdMap.has(stu.assigned_counselor_id)) {
      stu.assigned_counselor_id = userIdMap.get(stu.assigned_counselor_id);
    }
  });

  const studentCollections = [
    "surveys",
    "alerts",
    "wellbeingCheckins",
    "wellbeingReports",
    "supportRequests",
    "messages",
    "followups",
    "communications",
  ];

  studentCollections.forEach((col) => {
    const existingIds = new Set((targetDb[col] || []).map((x) => x.id));
    (localDb[col] || []).forEach((item) => {
      const mappedSid = studentIdMap.get(item.student_id);
      if (!mappedSid) return;
      const newItemId = item.id && item.id >= 1000 && !existingIds.has(item.id) ? item.id : nextId(targetDb);
      existingIds.add(newItemId);
      const copyItem = { ...item, id: newItemId, student_id: mappedSid };
      if (item.sender_user_id && userIdMap.has(item.sender_user_id)) {
        copyItem.sender_user_id = userIdMap.get(item.sender_user_id);
      }
      if (ASC_COLLECTIONS.includes(col)) targetDb[col].push(copyItem);
      else targetDb[col].unshift(copyItem);
    });
  });

  const existingNotifIds = new Set((targetDb.notifications || []).map((x) => x.id));
  (localDb.notifications || []).forEach((n) => {
    const mappedUid = userIdMap.get(n.user_id);
    if (!mappedUid) return;
    const newId = n.id && n.id >= 1000 && !existingNotifIds.has(n.id) ? n.id : nextId(targetDb);
    existingNotifIds.add(newId);
    targetDb.notifications.unshift({ ...n, id: newId, user_id: mappedUid });
  });

  Object.entries(localDb.flaggedThreads || {}).forEach(([oldSid, val]) => {
    const mappedSid = studentIdMap.get(Number(oldSid));
    if (mappedSid) targetDb.flaggedThreads[mappedSid] = Boolean(val);
  });

  return true;
}

async function fetchRemoteNode() {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 10000) : null;
    try {
      const res = await fetch(`${RTDB_BASE}.json`, {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/json" },
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!res.ok) throw new Error(`Cloud sync read failed (${res.status})`);
      return await res.json();
    } catch (err) {
      lastErr = err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  throw lastErr || new Error("Cloud sync read failed");
}

async function patchRemoteNode(patchPayload) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
  try {
    const res = await fetch(`${RTDB_BASE}.json`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patchPayload),
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!res.ok) throw new Error(`Cloud sync write failed (${res.status})`);
    return await res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function readPendingPatches() {
  try {
    const raw = localStorage.getItem(PENDING_PATCH_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writePendingPatches(payload) {
  try {
    if (!payload || Object.keys(payload).length === 0) {
      localStorage.removeItem(PENDING_PATCH_KEY);
    } else {
      localStorage.setItem(PENDING_PATCH_KEY, JSON.stringify(payload));
    }
  } catch {
    // ignore storage errors
  }
}

async function persistSyncedDb(db, snapshot, { requireRemote = false } = {}) {
  const patchPayload = { ...readPendingPatches() };
  const currentMap = buildSnapshotMap(db);

  currentMap.forEach((serialized, pathKey) => {
    if (!snapshot || snapshot.get(pathKey) !== serialized) {
      const [col, rawKey] = pathKey.split("/");
      if (col === "flaggedThreads") {
        patchPayload[pathKey] = JSON.parse(serialized);
      } else {
        patchPayload[pathKey] = sanitizeRecordForCloud(col, JSON.parse(serialized));
      }
    }
  });

  db._dirty = false;
  writeLocalDbCache(db);

  if (Object.keys(patchPayload).length === 0) {
    return;
  }

  try {
    await patchRemoteNode(patchPayload);
    writePendingPatches(null);
    db._cloudSynced = true;
    writeLocalDbCache(db);
    _cachedRemoteState = serializeCleanLocalDb(db);
    _cachedRemoteAt = Date.now();
  } catch (err) {
    writePendingPatches(patchPayload);
    if (requireRemote) {
      throw new Error("Unable to sync your new account to the cloud server. Please check your internet connection and try again.");
    }
    console.warn("[CloudSync] Deferred patch until reconnect:", err);
  }
}

async function loadSyncedDb({ forceRemote = false } = {}) {
  const now = Date.now();
  if (!forceRemote && _cachedRemoteState && now - _cachedRemoteAt < READ_CACHE_TTL_MS) {
    const cloned = JSON.parse(JSON.stringify(_cachedRemoteState));
    return {
      db: cloned,
      snapshot: buildSnapshotMap(cloned),
      remoteReachable: true,
    };
  }

  if (_inFlightFetchPromise && !forceRemote) {
    return _inFlightFetchPromise;
  }

  const runLoad = async () => {
    const localRaw = loadLocalDbRaw();
    let db = null;
    let snapshot = new Map();
    let remoteReachable = false;

    try {
      const remoteNode = await fetchRemoteNode();
      remoteReachable = true;
      db = hydrateFromRemoteNode(remoteNode);
      snapshot = buildSnapshotMap(db);

      const pending = readPendingPatches();
      if (Object.keys(pending).length > 0) {
        applyPendingPatchesToDb(db, pending);
        db._dirty = true;
      }

      if (localRaw && !localRaw._cloudSynced) {
        if (mergeLegacyLocalIntoRemote(localRaw, db)) {
          db._dirty = true;
        }
      }

      ensureStaticAdmin(db);
      if (db._dirty) {
        await persistSyncedDb(db, snapshot, { requireRemote: false });
        snapshot = buildSnapshotMap(db);
      } else {
        writeLocalDbCache(db);
      }
      _cachedRemoteState = serializeCleanLocalDb(db);
      _cachedRemoteAt = Date.now();
    } catch {
      db = localRaw ? hydrateFromRemoteNode({
        ...Object.fromEntries(ALL_COLLECTIONS.map((col) => [col, localRaw[col]])),
        flaggedThreads: localRaw.flaggedThreads || {},
      }) : createEmptyDatabase();
      db._cloudSynced = Boolean(localRaw && localRaw._cloudSynced);

      // If localRaw had un-synced legacy users without id or with plaintext password, preserve them cleanly
      if (localRaw && Array.isArray(localRaw.users)) {
        localRaw.users.forEach((lu) => {
          const match = db.users.find((u) => u.id === lu.id);
          if (match && typeof lu.password === "string" && !match.password_hash) {
            setUserPassword(match, lu.password);
          }
        });
      }

      ensureStaticAdmin(db);
      snapshot = buildSnapshotMap(db);
    }

    return { db, snapshot, remoteReachable };
  };

  if (!forceRemote) {
    _inFlightFetchPromise = runLoad().finally(() => {
      _inFlightFetchPromise = null;
    });
    return _inFlightFetchPromise;
  }

  return runLoad();
}

export async function syncCloudDatabase() {
  try {
    await loadSyncedDb({ forceRemote: true });
  } catch {
    // non-fatal startup warmup
  }
}

function getAuthUser(db, token) {
  if (!token || !token.startsWith("local_tok_")) return null;
  const userId = parseInt(token.replace("local_tok_", ""), 10);
  return db.users.find((u) => u.id === userId) || null;
}

function enrichUser(db, u) {
  const stu = u.student_id ? db.students.find((s) => s.id === u.student_id) : null;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    student_id: u.student_id || null,
    student_id_number: stu?.student_id_number || null,
    department: stu?.department || u.department || null,
    year_of_study: stu?.year_of_study || null,
    semester: stu?.semester || null,
    phone: stu?.phone || u.phone || null,
    parent_contact: stu?.parent_contact || null,
    designation: u.designation || null,
    specialization: u.specialization || null,
    office_location: u.office_location || null,
    office_hours: u.office_hours || null,
    max_caseload: u.max_caseload ?? 25,
    bio: u.bio || null,
    assigned_counselor_id: stu?.assigned_counselor_id || null,
    assigned_counselor_name: stu?.assigned_counselor_name || null,
  };
}

function studentSummaryRow(db, stu) {
  const stuSurveys = db.surveys.filter((s) => s.student_id === stu.id);
  const latest = stuSurveys[stuSurveys.length - 1] || null;
  const prev = stuSurveys.length > 1 ? stuSurveys[stuSurveys.length - 2] : null;
  const latestAss = latest?.assessment || null;
  const prevScore = prev?.assessment?.risk_score ?? null;
  const riskDelta =
    latestAss && prevScore !== null ? Number((latestAss.risk_score - prevScore).toFixed(1)) : null;
  const attentionReasons = [];
  if (latestAss?.risk_level === "High") attentionReasons.push("High Risk");
  if (riskDelta !== null && riskDelta >= 10) attentionReasons.push("Risk Escalating");
  if (!latestAss) attentionReasons.push("Unassessed");

  return {
    id: stu.id,
    student_id: stu.id,
    user_id: stu.user_id,
    name: stu.name,
    email: stu.email,
    student_id_number: stu.student_id_number,
    usn: stu.usn || stu.student_id_number,
    department: stu.department,
    year_of_study: stu.year_of_study,
    semester: stu.semester,
    phone: stu.phone,
    parent_contact: stu.parent_contact,
    assigned_counselor_id: stu.assigned_counselor_id || null,
    assigned_counselor_name: stu.assigned_counselor_name || null,
    assignment_status: stu.assigned_counselor_id ? "Assigned" : "Unassigned",
    registered_at: stu.created_at || stu.registered_at || null,
    counselor_status: stu.counselor_status || "Pending",
    latest_risk_score: latestAss?.risk_score ?? 0,
    latest_risk_score_value: latestAss?.risk_score ?? null,
    latest_risk_level: latestAss?.risk_level ?? "Unassessed",
    risk_score: latestAss?.risk_score ?? null,
    risk_level: latestAss?.risk_level ?? "Unassessed",
    risk_delta: riskDelta,
    risk_trend:
      riskDelta === null ? "Baseline" : riskDelta > 2 ? "Worsening" : riskDelta < -2 ? "Improving" : "Stable",
    sleep_hours: latest?.sleep_hours_per_night ?? null,
    stress_level: latest?.self_reported_stress ?? null,
    mood_energy: latest?.mood_energy ?? null,
    last_assessment_at: latest?.created_at || null,
    last_activity_at: stu.last_activity_at || latest?.created_at || null,
    days_since_update: latest?.created_at
      ? Math.max(0, Math.floor((Date.now() - new Date(latest.created_at).getTime()) / 86400000))
      : null,
    requires_attention: attentionReasons.length > 0 && latestAss?.risk_level === "High",
    attention_reasons: attentionReasons,
    needs_recent_update: !latest,
    is_stale: !latest,
    total_assessments: stuSurveys.length,
    open_alerts_count: db.alerts.filter(
      (a) => a.student_id === stu.id && !["RESOLVED", "Resolved"].includes(a.status)
    ).length,
  };
}

function addNotification(db, userId, category, title, message, target_page = "dashboard") {
  db.notifications.unshift({
    id: nextId(db),
    user_id: userId,
    category,
    title,
    message,
    target_page,
    is_read: false,
    created_at: nowIso(),
  });
}

export async function handleLocalApiRequest(endpoint, options = {}, token = null) {
  const [rawPath, rawQuery] = endpoint.split("?");
  const path = rawPath.replace(/\/+$/, "") || "/";
  const method = (options.method || "GET").toUpperCase();
  const forceRemote =
    method !== "GET" ||
    path.startsWith("/api/auth/") ||
    path === "/api/notifications/live" ||
    path === "/api/counselor/live-status";

  const ctx = await loadSyncedDb({ forceRemote });
  const result = await dispatchLocalApiRoute(path, rawQuery || "", method, options, token, ctx.db, ctx.remoteReachable);
  if (ctx.db._dirty) {
    await persistSyncedDb(ctx.db, ctx.snapshot, { requireRemote: path === "/api/auth/register" });
  }
  return result;
}

async function dispatchLocalApiRoute(path, rawQuery, method, options, token, db, remoteReachable) {
  const params = new URLSearchParams(rawQuery || "");
  const body = options.body ? JSON.parse(options.body) : {};
  const currentUser = getAuthUser(db, token);

  const requireAuth = () => {
    if (!currentUser) {
      const err = new Error("Authentication required.");
      err.status = 401;
      throw err;
    }
    return currentUser;
  };

  // --- AUTH ---
  if (path === "/api/auth/login" && method === "POST") {
    const identifier = (body.email || "").trim().toLowerCase();
    const rawPassword = body.password ?? "";
    if (!identifier || !rawPassword) {
      throw new Error("Please enter both email/username and password.");
    }

    let user = db.users.find((u) => (u.email || "").trim().toLowerCase() === identifier) || null;
    if (!user && !identifier.includes("@")) {
      const matchedStu = db.students.find(
        (s) =>
          (s.student_id_number || "").trim().toLowerCase() === identifier ||
          (s.usn || "").trim().toLowerCase() === identifier
      );
      if (matchedStu) {
        user =
          db.users.find((u) => u.student_id === matchedStu.id || u.id === matchedStu.user_id) || null;
      }
    }

    if (!user && !remoteReachable) {
      throw new Error("Unable to reach cloud account server. Check your internet connection and try again.");
    }
    if (!user || !verifyUserPassword(user, rawPassword)) {
      throw new Error("Invalid email or password.");
    }

    // Migrate legacy plaintext credentials to hashed storage automatically
    if (!user.password_hash) {
      setUserPassword(user, rawPassword);
    }
    user.last_login_at = nowIso();
    saveDb(db);
    return { access_token: `local_tok_${user.id}`, token_type: "bearer", user: enrichUser(db, user) };
  }

  if (path === "/api/auth/register" && method === "POST") {
    const email = (body.email || "").trim().toLowerCase();
    const name = (body.name || "").trim();
    const rawPassword = body.password ?? "";
    if (!name) throw new Error("Full name is required.");
    if (!email) throw new Error("Email address is required.");
    if (!rawPassword || rawPassword.length < 4) {
      throw new Error("Password must be at least 4 characters.");
    }
    if (db.users.some((u) => (u.email || "").trim().toLowerCase() === email)) {
      throw new Error("An account with this email already exists.");
    }

    const uid = nextId(db);
    const role = body.role || "student";
    let studentId = null;
    if (role === "student") {
      studentId = nextId(db);
      const usn = (body.student_id_number || `STU${String(studentId).slice(-6)}`).trim();
      db.students.push({
        id: studentId,
        user_id: uid,
        name,
        email,
        student_id_number: usn,
        usn,
        department: body.department || "General",
        year_of_study: Number(body.year_of_study || 1),
        semester: Number(body.semester || 1),
        phone: body.phone || null,
        parent_contact: body.parent_contact || null,
        assigned_counselor_id: null,
        assigned_counselor_name: null,
        assignment_status: "Unassigned",
        counselor_status: "Pending",
        wellbeing_frequency_days: 7,
        counselor_requested_additional: false,
        last_activity_at: nowIso(),
        created_at: nowIso(),
      });
    }
    const newUser = {
      id: uid,
      name,
      email,
      role,
      student_id: studentId,
      created_at: nowIso(),
    };
    setUserPassword(newUser, rawPassword);
    db.users.push(newUser);
    db.liveEvents.unshift({
      id: nextId(db),
      event_type: "student_registered",
      summary: `${name} registered`,
      created_at: nowIso(),
    });
    saveDb(db);
    return { access_token: `local_tok_${uid}`, token_type: "bearer", user: enrichUser(db, newUser) };
  }

  if (path === "/api/auth/me" && method === "GET") {
    return enrichUser(db, requireAuth());
  }

  if (path === "/api/auth/me" && method === "PATCH") {
    const u = requireAuth();
    if (body.email) {
      const cleanEmail = body.email.trim().toLowerCase();
      if (cleanEmail !== u.email.toLowerCase()) {
        if (db.users.some((other) => other.id !== u.id && other.email.toLowerCase() === cleanEmail)) {
          throw new Error("An account with this email already exists.");
        }
        u.email = cleanEmail;
      }
    }
    if (body.name) {
      u.name = body.name;
      if (u.role === "counselor") {
        db.students.forEach((s) => {
          if (s.assigned_counselor_id === u.id) s.assigned_counselor_name = u.name;
        });
      }
    }
    if (u.role === "counselor" || u.role === "admin") {
      if (body.phone !== undefined) u.phone = body.phone;
      if (body.department !== undefined) u.department = body.department;
      if (body.designation !== undefined) u.designation = body.designation;
      if (body.specialization !== undefined) u.specialization = body.specialization;
      if (body.office_location !== undefined) u.office_location = body.office_location;
      if (body.office_hours !== undefined) u.office_hours = body.office_hours;
      if (body.max_caseload !== undefined) u.max_caseload = Number(body.max_caseload);
      if (body.bio !== undefined) u.bio = body.bio;
    }
    if (u.student_id) {
      const stu = db.students.find((s) => s.id === u.student_id);
      if (stu) {
        if (body.name) stu.name = body.name;
        if (body.department !== undefined) stu.department = body.department;
        if (body.year_of_study !== undefined) stu.year_of_study = Number(body.year_of_study);
        if (body.semester !== undefined) stu.semester = Number(body.semester);
        if (body.phone !== undefined) stu.phone = body.phone;
        if (body.parent_contact !== undefined) stu.parent_contact = body.parent_contact;
      }
    }
    saveDb(db);
    return enrichUser(db, u);
  }

  if (path === "/api/auth/change-password" && method === "POST") {
    const u = requireAuth();
    if (!verifyUserPassword(u, body.current_password)) throw new Error("Current password is incorrect.");
    setUserPassword(u, body.new_password);
    saveDb(db);
    return { message: "Password updated successfully." };
  }

  if (path === "/api/auth/users" && method === "GET") {
    requireAuth();
    return db.users.map((u) => enrichUser(db, u));
  }

  // --- PREDICT ---
  if (path === "/api/predict/evaluate" && method === "POST") {
    return predictLocalBurnout(body);
  }

  if (path === "/api/predict/model-info" && method === "GET") {
    return MODEL_BENCHMARK_INFO;
  }

  // --- SURVEYS ---
  let m = path.match(/^\/api\/surveys\/submit\/(\d+)$/);
  if (m && method === "POST") {
    const u = requireAuth();
    const sid = Number(m[1]);
    if (u.role === "student" && u.student_id !== sid) {
      const err = new Error("Access denied: you may only submit your own check-in.");
      err.status = 403;
      throw err;
    }
    const stu = db.students.find((s) => s.id === sid);
    if (!stu) throw new Error("Student profile not found.");
    const pred = predictLocalBurnout(body);
    const createdAt = nowIso();
    const surveyId = nextId(db);
    const assId = nextId(db);
    const rec = {
      id: surveyId,
      student_id: sid,
      created_at: createdAt,
      ...body,
      assessment: { id: assId, created_at: createdAt, ...pred },
    };
    db.surveys.push(rec);
    stu.last_activity_at = createdAt;
    if (pred.risk_level === "High") {
      if (["Pending", "Resolved"].includes(stu.counselor_status)) stu.counselor_status = "New Alert";
      db.alerts.unshift({
        id: nextId(db),
        student_id: sid,
        risk_score: pred.risk_score,
        risk_level: pred.risk_level,
        status: "NEW",
        alert_reason: `High burnout risk score (${pred.risk_score}%) — human counselor review recommended.`,
        contributing_factors: pred.primary_drivers,
        created_at: createdAt,
        updated_at: createdAt,
        notes: [],
      });
    }
    if (stu.user_id) {
      addNotification(db, stu.user_id, "wellness", "Wellness update ready", "Your 10-Factor AI score and recommendations are ready.", "survey");
    }
    db.liveEvents.unshift({
      id: nextId(db),
      event_type: "survey_submitted",
      summary: `${stu.name} completed check-in (${pred.risk_level} Risk, ${pred.risk_score}%)`,
      created_at: createdAt,
    });
    saveDb(db);
    return rec.assessment;
  }

  m = path.match(/^\/api\/surveys\/history\/(\d+)$/);
  if (m && method === "GET") {
    const u = requireAuth();
    const sid = Number(m[1]);
    if (u.role === "student" && u.student_id !== sid) {
      const err = new Error("Access denied: you may only view your own check-in history.");
      err.status = 403;
      throw err;
    }
    return db.surveys
      .filter((s) => s.student_id === sid)
      .map((s) => ({
        ...s,
        risk_score: s.assessment?.risk_score ?? null,
        risk_level: s.assessment?.risk_level ?? null,
        risk_color: s.assessment?.risk_color ?? null,
      }));
  }

  m = path.match(/^\/api\/surveys\/latest\/(\d+)$/);
  if (m && method === "GET") {
    const u = requireAuth();
    const sid = Number(m[1]);
    if (u.role === "student" && u.student_id !== sid) {
      const err = new Error("Access denied: you may only view your own latest assessment.");
      err.status = 403;
      throw err;
    }
    const list = db.surveys.filter((s) => s.student_id === sid);
    return list.length ? list[list.length - 1].assessment : null;
  }

  // --- WELLBEING REPORTS & SUPPORT ---
  if (path === "/api/wellbeing/reports/status" && method === "GET") {
    const u = requireAuth();
    const stu = db.students.find((s) => s.id === u.student_id);
    const reports = db.wellbeingReports.filter((r) => r.student_id === u.student_id);
    const last = reports[0] || null;
    return {
      frequency_days: stu?.wellbeing_frequency_days || 7,
      total_reports: reports.length,
      submitted_this_period: Boolean(last),
      counselor_requested_additional: Boolean(stu?.counselor_requested_additional),
      reminder_message: last
        ? "Your weekly wellbeing report is logged. You can submit an update anytime."
        : "Please complete your structured 5-section wellbeing check-in.",
    };
  }

  if (path === "/api/wellbeing/reports/my" && method === "GET") {
    const u = requireAuth();
    const stu = db.students.find((s) => s.id === u.student_id);
    const reports = db.wellbeingReports.filter((r) => r.student_id === u.student_id);
    const support_requests = db.supportRequests.filter((sr) => sr.student_id === u.student_id);
    const latest = reports[0] || null;
    const prev = reports[1] || null;
    const comparison = latest && prev
      ? {
          has_comparison: true,
          comparison_note: "Comparing your previous wellbeing report against your latest submission.",
          metrics: [
            { metric: "Stress Level", previous: `${prev.stress_level}/10`, latest: `${latest.stress_level}/10` },
            { metric: "Motivation", previous: `${prev.motivation_level}/10`, latest: `${latest.motivation_level}/10` },
            { metric: "Sleep Hours", previous: `${prev.sleep_hours}h`, latest: `${latest.sleep_hours}h` },
            { metric: "Energy Level", previous: `${prev.energy_level}/10`, latest: `${latest.energy_level}/10` },
          ],
          areas_improved: latest.stress_level < prev.stress_level ? ["Lower Stress Level"] : [],
          areas_needing_support: latest.stress_level >= 7 ? ["Stress Management"] : [],
        }
      : { has_comparison: false, comparison_note: "Submit at least two reports to compare progress over time.", metrics: [], areas_improved: [], areas_needing_support: [] };

    return {
      cadence: {
        frequency_days: stu?.wellbeing_frequency_days || 7,
        total_reports: reports.length,
        submitted_this_period: Boolean(latest),
        counselor_requested_additional: Boolean(stu?.counselor_requested_additional),
        reminder_message: latest ? "Weekly wellbeing check-in active." : "Complete your first wellbeing report.",
      },
      reports,
      support_requests,
      comparison,
    };
  }

  if (path === "/api/wellbeing/reports" && method === "POST") {
    const u = requireAuth();
    const stu = db.students.find((s) => s.id === u.student_id);
    const supportRequested = Boolean(body.wants_counselor_discussion || (body.support_options || []).some((x) => x !== "I am doing fine currently."));
    const report = {
      id: nextId(db),
      student_id: u.student_id,
      created_at: nowIso(),
      ...body,
      management_category: body.stress_level >= 7 || supportRequested ? "Needs Attention" : "Doing Well",
      support_requested: supportRequested,
      is_requested_followup: Boolean(stu?.counselor_requested_additional),
      lifestyle_support_highlights: body.sleep_hours < 7 ? ["Sleep below 7h target"] : ["Healthy sleep duration"],
    };
    if (stu) stu.counselor_requested_additional = false;
    db.wellbeingReports.unshift(report);
    db.liveEvents.unshift({ id: nextId(db), event_type: "wellbeing_report_submitted", summary: `${u.name} submitted a wellbeing report`, created_at: nowIso() });
    saveDb(db);
    return report;
  }

  if (path === "/api/wellbeing/support-requests" && method === "POST") {
    const u = requireAuth();
    const stu = db.students.find((s) => s.id === u.student_id);
    if (!stu || !stu.assigned_counselor_id) {
      throw new Error("You are not able to send this message because you are not assigned to any counselor.");
    }
    const req = {
      id: nextId(db),
      student_id: u.student_id,
      student_name: u.name,
      support_types: body.support_types || [],
      message: body.message || "",
      status: "Pending",
      created_at: nowIso(),
    };
    db.supportRequests.unshift(req);
    db.liveEvents.unshift({ id: nextId(db), event_type: "support_requested", summary: `${u.name} requested counselor support`, created_at: nowIso() });
    saveDb(db);
    return req;
  }

  if (path === "/api/wellbeing/settings/frequency" && method === "PATCH") {
    const u = requireAuth();
    const freq = Number(body.frequency_days || 7);
    if (body.student_id) {
      const stu = db.students.find((s) => s.id === Number(body.student_id));
      if (stu) stu.wellbeing_frequency_days = freq;
    } else {
      db.students
        .filter((s) => (u.role === "admin" ? true : s.assigned_counselor_id === u.id))
        .forEach((s) => { s.wellbeing_frequency_days = freq; });
    }
    saveDb(db);
    return { frequency_days: freq };
  }

  if (path === "/api/counselor/wellbeing/dashboard" && method === "GET") {
    const u = requireAuth();
    const visibleStudents = db.students.filter((s) =>
      u.role === "admin" ? true : s.assigned_counselor_id === u.id
    );
    const visibleIds = new Set(visibleStudents.map((s) => s.id));
    const visibleSupportRequests = db.supportRequests.filter((sr) => visibleIds.has(sr.student_id));
    const rows = visibleStudents.map((s) => {
      const latestRep = db.wellbeingReports.find((r) => r.student_id === s.id);
      const hasSr = visibleSupportRequests.some((sr) => sr.student_id === s.id && sr.status !== "Resolved");
      return {
        student_id: s.id,
        name: s.name,
        usn: s.student_id_number,
        department: s.department,
        category: hasSr ? "Support Requested" : latestRep?.management_category || "No Recent Update",
        latest_report: latestRep || null,
      };
    });
    return {
      summary: {
        total_assigned_students: rows.length,
        submitted_reports_count: rows.filter((r) => r.latest_report).length,
        no_recent_report_count: rows.filter((r) => !r.latest_report).length,
        reporting_difficulties_count: rows.filter((r) => r.category === "Needs Attention").length,
        support_requested_count: visibleSupportRequests.filter((sr) => sr.status !== "Resolved").length,
        followup_pending_count: db.followups.filter((f) => visibleIds.has(f.student_id) && f.status === "Scheduled").length,
        improved_wellbeing_count: rows.filter((r) => r.category === "Doing Well").length,
      },
      category_notice: "Non-diagnostic student wellbeing monitoring categories.",
      categories: {
        doing_well: rows.filter((r) => r.category === "Doing Well"),
        needs_attention: rows.filter((r) => r.category === "Needs Attention"),
        support_requested: rows.filter((r) => r.category === "Support Requested"),
        followup_pending: [],
        no_recent_update: rows.filter((r) => r.category === "No Recent Update"),
      },
      support_requests: visibleSupportRequests,
    };
  }

  m = path.match(/^\/api\/counselor\/wellbeing\/student\/(\d+)$/);
  if (m && method === "GET") {
    requireAuth();
    const sid = Number(m[1]);
    return {
      reports: db.wellbeingReports.filter((r) => r.student_id === sid),
      support_requests: db.supportRequests.filter((sr) => sr.student_id === sid),
    };
  }

  m = path.match(/^\/api\/counselor\/wellbeing\/request-report\/(\d+)$/);
  if (m && method === "POST") {
    requireAuth();
    const stu = db.students.find((s) => s.id === Number(m[1]));
    if (stu) stu.counselor_requested_additional = true;
    saveDb(db);
    return { status: "requested" };
  }

  m = path.match(/^\/api\/counselor\/wellbeing\/support-requests\/(\d+)$/);
  if (m && method === "PATCH") {
    requireAuth();
    const sr = db.supportRequests.find((x) => x.id === Number(m[1]));
    if (sr) Object.assign(sr, body);
    saveDb(db);
    return sr || {};
  }

  // --- NOTIFICATIONS ---
  if (path === "/api/notifications" && method === "GET") {
    const u = requireAuth();
    const unreadOnly = params.get("unread_only") === "true";
    const items = db.notifications.filter((n) => n.user_id === u.id && (!unreadOnly || !n.is_read));
    return { items, unread_count: db.notifications.filter((n) => n.user_id === u.id && !n.is_read).length };
  }
  if (path === "/api/notifications/live" && method === "GET") {
    const u = requireAuth();
    return { unread_count: db.notifications.filter((n) => n.user_id === u.id && !n.is_read).length };
  }
  m = path.match(/^\/api\/notifications\/(\d+)\/read$/);
  if (m && method === "POST") {
    requireAuth();
    const n = db.notifications.find((x) => x.id === Number(m[1]));
    if (n) n.is_read = true;
    saveDb(db);
    return { ok: true };
  }
  if (path === "/api/notifications/read-all" && method === "POST") {
    const u = requireAuth();
    db.notifications.filter((n) => n.user_id === u.id).forEach((n) => { n.is_read = true; });
    saveDb(db);
    return { ok: true };
  }

  // --- MESSAGES ---
  if (path === "/api/messages/my-thread" && method === "GET") {
    const u = requireAuth();
    const stu = db.students.find((s) => s.id === u.student_id);
    const msgs = db.messages.filter((msg) => msg.student_id === u.student_id);
    return {
      id: u.student_id,
      student_id: u.student_id,
      student_name: u.name,
      usn: stu?.student_id_number || "",
      counselor_id: stu?.assigned_counselor_id || null,
      counselor_name: stu?.assigned_counselor_name || null,
      flagged_for_followup: Boolean(db.flaggedThreads[u.student_id]),
      unread_count: msgs.filter((msg) => msg.sender_user_id !== u.id && !msg.is_read).length,
      messages: msgs,
    };
  }
  if (path === "/api/messages/my-thread" && method === "POST") {
    const u = requireAuth();
    const stu = db.students.find((s) => s.id === u.student_id);
    if (!stu || !stu.assigned_counselor_id) {
      throw new Error("You are not able to send this message because you are not assigned to any counselor.");
    }
    const msg = {
      id: nextId(db),
      student_id: u.student_id,
      sender_user_id: u.id,
      sender_name: u.name,
      sender_role: u.role,
      body: body.body,
      is_read: false,
      created_at: nowIso(),
    };
    db.messages.push(msg);
    saveDb(db);
    return msg;
  }
  if (path === "/api/messages/my-thread/read" && method === "POST") {
    const u = requireAuth();
    db.messages.filter((msg) => msg.student_id === u.student_id && msg.sender_user_id !== u.id).forEach((msg) => { msg.is_read = true; });
    saveDb(db);
    return { ok: true };
  }
  if (path === "/api/counselor/messages" && method === "GET") {
    const u = requireAuth();
    const q = (params.get("search") || "").toLowerCase();
    return db.students
      .filter((s) => (u.role === "admin" ? true : s.assigned_counselor_id === u.id))
      .filter((s) => !q || s.name.toLowerCase().includes(q) || s.student_id_number.toLowerCase().includes(q))
      .map((s) => {
        const msgs = db.messages.filter((msg) => msg.student_id === s.id);
        const last = msgs[msgs.length - 1];
        return {
          id: s.id,
          student_id: s.id,
          student_name: s.name,
          usn: s.student_id_number,
          department: s.department,
          flagged_for_followup: Boolean(db.flaggedThreads[s.id]),
          unread_count: msgs.filter((msg) => msg.sender_role === "student" && !msg.is_read).length,
          last_message_preview: last?.body || "No messages yet",
          last_message_at: last?.created_at || null,
        };
      });
  }
  m = path.match(/^\/api\/counselor\/messages\/(\d+)$/);
  if (m && method === "GET") {
    const u = requireAuth();
    const sid = Number(m[1]);
    const stu = db.students.find((s) => s.id === sid);
    return {
      id: sid,
      student_id: sid,
      student_name: stu?.name || "Student",
      usn: stu?.student_id_number || "",
      student_phone: stu?.phone || null,
      counselor_id: stu?.assigned_counselor_id || null,
      counselor_name: stu?.assigned_counselor_name || (u.role === "admin" ? u.name : null),
      flagged_for_followup: Boolean(db.flaggedThreads[sid]),
      unread_count: 0,
      messages: db.messages.filter((msg) => msg.student_id === sid),
    };
  }
  if (m && method === "POST") {
    const u = requireAuth();
    const sid = Number(m[1]);
    const msg = {
      id: nextId(db),
      student_id: sid,
      sender_user_id: u.id,
      sender_name: u.name,
      sender_role: u.role,
      body: body.body,
      is_read: false,
      created_at: nowIso(),
    };
    db.messages.push(msg);
    saveDb(db);
    return msg;
  }
  m = path.match(/^\/api\/counselor\/messages\/(\d+)\/read$/);
  if (m && method === "POST") {
    requireAuth();
    const sid = Number(m[1]);
    db.messages.filter((msg) => msg.student_id === sid && msg.sender_role === "student").forEach((msg) => { msg.is_read = true; });
    saveDb(db);
    return { ok: true };
  }
  m = path.match(/^\/api\/counselor\/messages\/(\d+)\/flag$/);
  if (m && method === "PATCH") {
    requireAuth();
    const sid = Number(m[1]);
    const val = params.get("flagged");
    db.flaggedThreads[sid] = val !== null ? val === "true" : !db.flaggedThreads[sid];
    saveDb(db);
    return { flagged_for_followup: db.flaggedThreads[sid] };
  }

  // --- ANNOUNCEMENTS ---
  if (path === "/api/counselor/announcements" && method === "GET") {
    requireAuth();
    return db.announcements;
  }
  if (path === "/api/counselor/announcements" && method === "POST") {
    const u = requireAuth();
    const item = {
      id: nextId(db),
      ...body,
      counselor_id: u.id,
      counselor_name: u.name,
      created_by_role: u.role,
      created_by_name: u.name,
      created_at: nowIso(),
      read_by_user_ids: [],
    };
    db.announcements.unshift(item);
    saveDb(db);
    return item;
  }
  m = path.match(/^\/api\/counselor\/announcements\/(\d+)$/);
  if (m && method === "PATCH") {
    requireAuth();
    const item = db.announcements.find((a) => a.id === Number(m[1]));
    if (item) Object.assign(item, body);
    saveDb(db);
    return item || {};
  }
  if (path === "/api/announcements/my" && method === "GET") {
    const u = requireAuth();
    const stu = db.students.find((s) => s.id === u.student_id);
    return db.announcements
      .filter((a) => {
        if (a.status === "Withdrawn" || a.status === "Archived") return false;
        if (a.created_by_role === "admin") return true;
        return Boolean(stu?.assigned_counselor_id && a.counselor_id === stu.assigned_counselor_id);
      })
      .map((a) => ({ ...a, is_read: (a.read_by_user_ids || []).includes(u.id) }));
  }
  m = path.match(/^\/api\/announcements\/(\d+)\/read$/);
  if (m && method === "POST") {
    const u = requireAuth();
    const item = db.announcements.find((a) => a.id === Number(m[1]));
    if (item && !(item.read_by_user_ids || []).includes(u.id)) {
      item.read_by_user_ids = [...(item.read_by_user_ids || []), u.id];
    }
    saveDb(db);
    return { ok: true };
  }

  // --- FOLLOW-UPS ---
  if (path === "/api/counselor/followups" && method === "GET") {
    const u = requireAuth();
    const st = params.get("status") || "ALL";
    const sid = params.get("student_id");
    const visibleIds = new Set(
      db.students
        .filter((s) => (u.role === "admin" ? true : s.assigned_counselor_id === u.id))
        .map((s) => s.id)
    );
    return db.followups.filter(
      (f) => visibleIds.has(f.student_id) && (st === "ALL" || f.status === st) && (!sid || f.student_id === Number(sid))
    );
  }
  if (path === "/api/counselor/followups" && method === "POST") {
    const u = requireAuth();
    const stu = db.students.find((s) => s.id === Number(body.student_id));
    const fu = { id: nextId(db), ...body, student_name: stu?.name || "Student", counselor_name: u.name, status: "Scheduled", created_at: nowIso() };
    db.followups.unshift(fu);
    saveDb(db);
    return fu;
  }
  m = path.match(/^\/api\/counselor\/followups\/(\d+)$/);
  if (m && method === "PATCH") {
    requireAuth();
    const fu = db.followups.find((f) => f.id === Number(m[1]));
    if (fu) Object.assign(fu, body);
    saveDb(db);
    return fu || {};
  }
  if (path === "/api/followups/my" && method === "GET") {
    const u = requireAuth();
    return db.followups.filter((f) => f.student_id === u.student_id);
  }

  // --- COUNSELOR MONITORING & ANALYTICS ---
  if (path === "/api/counselor/live-status" && method === "GET") {
    requireAuth();
    return { version: db.liveEvents.length, latest_event: db.liveEvents[0] || null, recent_events: db.liveEvents.slice(0, 10) };
  }
  if (path === "/api/counselor/filter-options" && method === "GET") {
    const u = requireAuth();
    const visibleStudents = db.students.filter((s) =>
      u.role === "admin" ? true : s.assigned_counselor_id === u.id
    );
    return {
      departments: [...new Set(visibleStudents.map((s) => s.department).filter(Boolean))],
      semesters: [...new Set(visibleStudents.map((s) => s.semester).filter(Boolean))].sort((a, b) => a - b),
    };
  }
  if (path === "/api/counselor/audit-logs" && method === "GET") {
    requireAuth();
    return db.auditLogs;
  }
  if (path === "/api/analytics/cohort-summary" && method === "GET") {
    const u = requireAuth();
    const visibleStudents = db.students.filter((s) =>
      u.role === "admin" ? true : s.assigned_counselor_id === u.id
    );
    const visibleIds = new Set(visibleStudents.map((s) => s.id));
    const rows = visibleStudents.map((s) => studentSummaryRow(db, s));
    const assessed = rows.filter((r) => r.risk_score !== null);
    const deptBreakdown = {};
    rows.forEach((r) => {
      const d = r.department || "General";
      if (!deptBreakdown[d]) deptBreakdown[d] = { Low: 0, Moderate: 0, High: 0 };
      if (["Low", "Moderate", "High"].includes(r.risk_level)) deptBreakdown[d][r.risk_level] += 1;
    });
    const latestSurveys = visibleStudents.map((s) => {
      const list = db.surveys.filter((x) => x.student_id === s.id);
      return list[list.length - 1];
    }).filter(Boolean);
    const avgStress = latestSurveys.length ? latestSurveys.reduce((a, b) => a + Number(b.self_reported_stress || 0), 0) / latestSurveys.length : 0;
    const avgSleep = latestSurveys.length ? latestSurveys.reduce((a, b) => a + Number(b.sleep_hours_per_night || 0), 0) / latestSurveys.length : 0;
    const avgScore = assessed.length ? assessed.reduce((a, b) => a + Number(b.risk_score || 0), 0) / assessed.length : 0;

    return {
      total_students: rows.length,
      assessed_students: assessed.length,
      low_risk_count: assessed.filter((r) => r.risk_level === "Low").length,
      moderate_risk_count: assessed.filter((r) => r.risk_level === "Moderate").length,
      high_risk_count: assessed.filter((r) => r.risk_level === "High").length,
      active_alerts: db.alerts.filter((a) => visibleIds.has(a.student_id) && !["RESOLVED", "Resolved"].includes(a.status)).length,
      attention_required_count: rows.filter((r) => r.requires_attention).length,
      overdue_updates_count: rows.filter((r) => r.is_stale).length,
      average_stress: Number(avgStress.toFixed(1)),
      average_sleep: Number(avgSleep.toFixed(1)),
      average_burnout_score: Number(avgScore.toFixed(1)),
      department_breakdown: deptBreakdown,
    };
  }
  if (path === "/api/counselor/alerts" && method === "GET") {
    const u = requireAuth();
    const st = params.get("status") || "ALL";
    const visibleIds = new Set(
      db.students
        .filter((s) => (u.role === "admin" ? true : s.assigned_counselor_id === u.id))
        .map((s) => s.id)
    );
    return db.alerts
      .filter((a) => visibleIds.has(a.student_id) && (st === "ALL" || a.status.toUpperCase() === st.toUpperCase()))
      .map((a) => {
        const stu = db.students.find((s) => s.id === a.student_id);
        return {
          ...a,
          student_name: stu?.name || "Student",
          student_id_number: stu?.student_id_number || "",
          department: stu?.department || "",
          phone: stu?.phone || null,
          parent_contact: stu?.parent_contact || null,
          notes_count: (a.notes || []).length,
          recent_notes: a.notes || [],
        };
      });
  }
  m = path.match(/^\/api\/counselor\/alerts\/(\d+)\/status$/);
  if (m && method === "PATCH") {
    const u = requireAuth();
    const alert = db.alerts.find((a) => a.id === Number(m[1]));
    if (!alert) throw new Error("Alert not found.");
    alert.status = body.status || alert.status;
    alert.updated_at = nowIso();
    if (body.note_content) {
      alert.notes = alert.notes || [];
      alert.notes.unshift({
        id: nextId(db),
        counselor_name: body.counselor_name || u.name,
        note_content: body.note_content,
        action_taken: body.action_taken || "Updated",
        created_at: nowIso(),
      });
    }
    saveDb(db);
    return alert;
  }
  if (path === "/api/counselor/students" && method === "GET") {
    const u = requireAuth();
    const q = (params.get("search") || "").toLowerCase();
    const riskF = (params.get("risk_filter") || "ALL").toUpperCase();
    const deptF = params.get("department") || "ALL";
    return db.students
      .filter((s) => (u.role === "admin" ? true : s.assigned_counselor_id === u.id))
      .map((s) => studentSummaryRow(db, s))
      .filter((r) => {
        if (riskF !== "ALL" && r.risk_level.toUpperCase() !== riskF) return false;
        if (deptF !== "ALL" && r.department !== deptF) return false;
        if (q && !(`${r.name} ${r.usn} ${r.department}`.toLowerCase().includes(q))) return false;
        return true;
      });
  }
  m = path.match(/^\/api\/counselor\/students\/(\d+)$/);
  if (m && method === "GET") {
    requireAuth();
    const sid = Number(m[1]);
    const stu = db.students.find((s) => s.id === sid);
    if (!stu) throw new Error("Student not found.");
    const summary = studentSummaryRow(db, stu);
    const stuSurveys = db.surveys.filter((s) => s.student_id === sid).slice().reverse();
    const assessments = stuSurveys.map((s) => ({
      assessment_id: s.assessment?.id,
      survey_id: s.id,
      created_at: s.created_at,
      risk_score: s.assessment?.risk_score ?? 0,
      risk_level: s.assessment?.risk_level ?? "Low",
      risk_color: s.assessment?.risk_color ?? "#10B981",
      model_used: "Logistic Regression",
      primary_drivers: s.assessment?.primary_drivers || [],
      protective_factors: s.assessment?.protective_factors || [],
      ...s,
    }));
    return {
      ...summary,
      latest_assessment: stuSurveys[0]?.assessment || null,
      assessments,
      history: stuSurveys.slice().reverse().map((s) => ({
        ...s,
        risk_score: s.assessment?.risk_score ?? null,
        risk_level: s.assessment?.risk_level ?? null,
      })),
      alerts: db.alerts.filter((a) => a.student_id === sid),
      communications: db.communications.filter((c) => c.student_id === sid),
    };
  }
  m = path.match(/^\/api\/counselor\/students\/(\d+)\/status$/);
  if (m && method === "PATCH") {
    requireAuth();
    const stu = db.students.find((s) => s.id === Number(m[1]));
    if (stu) stu.counselor_status = body.counselor_status || stu.counselor_status;
    saveDb(db);
    return { counselor_status: stu?.counselor_status };
  }
  m = path.match(/^\/api\/counselor\/students\/(\d+)\/communications$/);
  if (m && method === "POST") {
    const u = requireAuth();
    const item = { id: nextId(db), student_id: Number(m[1]), counselor_name: u.name, source_type: "communication", ...body, created_at: nowIso() };
    db.communications.unshift(item);
    saveDb(db);
    return item;
  }
  m = path.match(/^\/api\/counselor\/students\/(\d+)\/call-log$/);
  if (m && method === "POST") {
    const u = requireAuth();
    const sid = Number(m[1]);
    const stu = db.students.find((s) => s.id === sid);
    const rawPhone = body.phone_number || (body.target === "parent" ? stu?.parent_contact : stu?.phone) || "";
    const sanitized = String(rawPhone).replace(/[^\d+]/g, "");
    const item = { id: nextId(db), student_id: sid, counselor_name: u.name, source_type: "call_log", ...body, created_at: nowIso() };
    db.communications.unshift(item);
    saveDb(db);
    return { status: "call_logged", phone_number: rawPhone, tel_uri: `tel:${sanitized}` };
  }

  // --- ASSIGNMENTS ---
  if (path === "/api/counselor/admin/counselor-monitoring" && method === "GET") {
    const u = requireAuth();
    if (u.role !== "admin") {
      const err = new Error("Administrator privileges required.");
      err.status = 403;
      throw err;
    }
    const counselors = db.users.filter((usr) => usr.role === "counselor");
    const openStatuses = new Set(["NEW", "IN_REVIEW", "New Alert", "Under Review", "Follow-up Required"]);
    const counselorRows = counselors.map((c) => {
      const assignedStudents = db.students.filter((s) => s.assigned_counselor_id === c.id);
      const stuEvaluations = assignedStudents.map((s) => {
        const row = studentSummaryRow(db, s);
        const stuAlerts = db.alerts.filter((a) => a.student_id === s.id);
        const openAlerts = stuAlerts.filter((a) => openStatuses.has(a.status));
        const unreviewedAlerts = openAlerts.filter((a) => ["NEW", "New Alert"].includes(a.status) && (a.notes || []).length === 0);
        const comms = db.communications.filter((cm) => cm.student_id === s.id);
        const alertNotes = stuAlerts.flatMap((a) => a.notes || []);
        const followups = db.followups.filter((f) => f.student_id === s.id);
        const counselorMsgs = db.messages.filter((msg) => msg.student_id === s.id && msg.sender_role === "counselor");
        const pendingSupport = db.supportRequests.filter((sr) => sr.student_id === s.id && ["Pending", "New"].includes(sr.status));

        const outreachCount = comms.length + alertNotes.length + followups.length + counselorMsgs.length;
        const dates = [
          ...comms.map((x) => x.created_at),
          ...alertNotes.map((x) => x.created_at),
          ...followups.map((x) => x.created_at),
          ...counselorMsgs.map((x) => x.created_at),
        ].filter(Boolean).sort();
        const lastOutreachAt = dates.length > 0 ? dates[dates.length - 1] : null;
        const cStatus = row.counselor_status || "Pending";
        const gaps = [];
        if (unreviewedAlerts.length > 0) gaps.push(`${unreviewedAlerts.length} new risk alert(s) awaiting triage`);
        if (row.latest_risk_level === "High" && cStatus === "Pending" && outreachCount === 0) {
          gaps.push("High-risk student still Pending with no outreach logged");
        } else if (row.requires_attention && cStatus === "Pending" && outreachCount === 0 && unreviewedAlerts.length === 0) {
          gaps.push("Flagged student awaiting initial counselor contact");
        }
        if (row.needs_recent_update && db.surveys.some((sv) => sv.student_id === s.id) && (cStatus === "Pending" || !cStatus) && outreachCount === 0) {
          gaps.push("Overdue check-in with no counselor follow-up");
        }
        if (pendingSupport.length > 0) gaps.push(`${pendingSupport.length} open support request(s) awaiting response`);

        const ok = gaps.length === 0;
        const note = ok
          ? (outreachCount > 0 ? `Monitored (${outreachCount} outreach action(s), status: ${cStatus})` : cStatus !== "Pending" ? `Active oversight (status: ${cStatus})` : "Up to date (low risk / no pending actions)")
          : gaps.join("; ");

        return {
          student_id: s.id,
          name: row.name,
          usn: row.usn,
          department: row.department,
          year_of_study: row.year_of_study,
          semester: row.semester,
          phone: row.phone,
          latest_risk_level: row.latest_risk_level,
          latest_risk_score: row.latest_risk_score_value,
          counselor_status: cStatus,
          requires_attention: row.requires_attention,
          needs_recent_update: row.needs_recent_update,
          open_alerts_count: openAlerts.length,
          outreach_count: outreachCount,
          last_outreach_at: lastOutreachAt,
          last_check_in_at: row.last_assessment_at,
          is_properly_monitored: ok,
          monitoring_gaps: gaps,
          monitoring_note: note,
        };
      });

      const assignedCount = stuEvaluations.length;
      const monitoredOk = stuEvaluations.filter((r) => r.is_properly_monitored).length;
      const gapCount = assignedCount - monitoredOk;
      const verdict = assignedCount === 0 ? "No Students Assigned" : gapCount === 0 ? "Monitoring Properly" : "Monitoring Gaps";

      return {
        counselor_id: c.id,
        name: c.name,
        email: c.email,
        last_login_at: c.last_login_at || null,
        assigned_students_count: assignedCount,
        properly_monitored_count: monitoredOk,
        gap_students_count: gapCount,
        high_risk_count: stuEvaluations.filter((r) => r.latest_risk_level === "High").length,
        attention_required_count: stuEvaluations.filter((r) => r.requires_attention).length,
        open_alerts_count: stuEvaluations.reduce((a, b) => a + b.open_alerts_count, 0),
        total_outreach_actions: stuEvaluations.reduce((a, b) => a + b.outreach_count, 0),
        compliance_rate: assignedCount > 0 ? Number(((monitoredOk / assignedCount) * 100).toFixed(1)) : 100.0,
        monitoring_verdict: verdict,
        students: stuEvaluations,
      };
    });

    const unassigned = db.students.filter((s) => !s.assigned_counselor_id).map((s) => ({
      student_id: s.id,
      name: s.name,
      usn: s.usn || s.student_id_number,
      department: s.department || "General",
      year_of_study: s.year_of_study,
      semester: s.semester,
    }));

    return {
      total_counselors: counselorRows.length,
      compliant_counselors: counselorRows.filter((c) => c.monitoring_verdict !== "Monitoring Gaps").length,
      counselors_with_gaps: counselorRows.filter((c) => c.monitoring_verdict === "Monitoring Gaps").length,
      total_assigned_students: counselorRows.reduce((a, b) => a + b.assigned_students_count, 0),
      total_unassigned_students: unassigned.length,
      total_properly_monitored: counselorRows.reduce((a, b) => a + b.properly_monitored_count, 0),
      total_monitoring_gaps: counselorRows.reduce((a, b) => a + b.gap_students_count, 0),
      counselors: counselorRows,
      unassigned_students: unassigned,
    };
  }

  if (path === "/api/assignments/overview" && method === "GET") {
    requireAuth();
    const openStatuses = new Set(["NEW", "IN_REVIEW", "New Alert", "Under Review", "Follow-up Required"]);
    const assignedCount = db.students.filter((s) => s.assigned_counselor_id).length;
    return {
      total_students: db.students.length,
      assigned_count: assignedCount,
      unassigned_count: db.students.length - assignedCount,
      pending_requests_count: db.assignmentRequests.filter((r) => r.status === "Pending").length,
      counselors: db.users.filter((u) => u.role === "counselor").map((c) => {
        const cStudents = db.students.filter((s) => s.assigned_counselor_id === c.id);
        const cIds = new Set(cStudents.map((s) => s.id));
        return {
          counselor_id: c.id,
          id: c.id,
          name: c.name,
          email: c.email,
          assigned_count: cStudents.length,
          pending_alerts: db.alerts.filter((a) => cIds.has(a.student_id) && openStatuses.has(a.status)).length,
        };
      }),
    };
  }
  if (path === "/api/assignments/allocation" && method === "GET") {
    requireAuth();
    const st = (params.get("assignment_status") || "Unassigned").toLowerCase();
    const searchQ = (params.get("search") || "").trim().toLowerCase();
    const usnQ = (params.get("usn") || "").trim().toLowerCase();
    const nameQ = (params.get("name") || "").trim().toLowerCase();
    const deptQ = (params.get("department") || "ALL").trim();
    const semRaw = params.get("semester");
    const semQ = semRaw ? Number(semRaw) : null;

    return db.students
      .filter((s) => {
        if (st === "unassigned") return !s.assigned_counselor_id;
        if (st === "assigned") return Boolean(s.assigned_counselor_id);
        return true;
      })
      .filter((s) => {
        if (deptQ && deptQ.toUpperCase() !== "ALL" && (s.department || "").toLowerCase() !== deptQ.toLowerCase()) return false;
        if (semQ && Number(s.semester) !== semQ) return false;
        const uName = (s.name || "").toLowerCase();
        const uEmail = (s.email || "").toLowerCase();
        const sUsn = (s.usn || s.student_id_number || "").toLowerCase();
        if (usnQ && !sUsn.includes(usnQ)) return false;
        if (nameQ && !uName.includes(nameQ)) return false;
        if (searchQ && !`${uName} ${uEmail} ${sUsn} ${(s.department || "").toLowerCase()} ${s.phone || ""}`.includes(searchQ)) return false;
        return true;
      })
      .map((s) => studentSummaryRow(db, s));
  }
  if (path === "/api/assignments/my-students" && method === "GET") {
    const u = requireAuth();
    const q = (params.get("search") || "").toLowerCase();
    const riskF = (params.get("risk_filter") || "ALL").toUpperCase();
    return db.students
      .filter((s) => (u.role === "admin" ? true : s.assigned_counselor_id === u.id))
      .map((s) => studentSummaryRow(db, s))
      .filter((r) => {
        if (riskF !== "ALL" && r.latest_risk_level.toUpperCase() !== riskF) return false;
        if (q && !`${r.name} ${r.usn} ${r.department}`.toLowerCase().includes(q)) return false;
        return true;
      });
  }
  if (path === "/api/assignments/assign-to-me" && method === "POST") {
    const u = requireAuth();
    const assignedIds = [];
    const skipped = [];
    (body.student_ids || []).forEach((sid) => {
      const s = db.students.find((x) => x.id === Number(sid));
      if (!s) {
        skipped.push({ student_id: Number(sid), reason: "Student not found." });
        return;
      }
      if (s.assigned_counselor_id) {
        skipped.push({ student_id: s.id, reason: `Already assigned to ${s.assigned_counselor_name || "another counselor"}.` });
        return;
      }
      s.assigned_counselor_id = u.id;
      s.assigned_counselor_name = u.name;
      s.assignment_status = "Assigned";
      assignedIds.push(s.id);
      db.assignmentHistory.unshift({
        id: nextId(db),
        student_id: s.id,
        student_name: s.name,
        usn: s.student_id_number || "",
        action: "ASSIGNED",
        previous_counselor_id: null,
        previous_counselor_name: null,
        counselor_id: u.id,
        counselor_name: u.name,
        notes: "Self-assigned from Student Allocation",
        created_at: nowIso(),
      });
      if (s.user_id) {
        addNotification(db, s.user_id, "general", "Student Counselor Assigned", `You have been assigned to counselor ${u.name}.`, "messages");
      }
    });
    saveDb(db);
    return {
      assigned_ids: assignedIds,
      skipped,
      message: assignedIds.length
        ? `Assigned ${assignedIds.length} student(s) to ${u.name}.`
        : "No eligible unassigned students were assigned.",
    };
  }
  if (path === "/api/assignments/admin/assign" && method === "POST") {
    const u = requireAuth();
    if (u.role !== "admin") throw new Error("Administrator privileges required.");
    const counselor = db.users.find((c) => c.id === Number(body.counselor_id) && c.role === "counselor");
    if (!counselor) throw new Error("Target counselor not found.");
    const assignedIds = [];
    const skipped = [];
    (body.student_ids || []).forEach((sid) => {
      const s = db.students.find((x) => x.id === Number(sid));
      if (!s) {
        skipped.push({ student_id: Number(sid), reason: "Student not found." });
        return;
      }
      if (s.assigned_counselor_id) {
        skipped.push({ student_id: s.id, reason: `Already assigned to ${s.assigned_counselor_name || "another counselor"}.` });
        return;
      }
      s.assigned_counselor_id = counselor.id;
      s.assigned_counselor_name = counselor.name;
      s.assignment_status = "Assigned";
      assignedIds.push(s.id);
      db.assignmentHistory.unshift({
        id: nextId(db),
        student_id: s.id,
        student_name: s.name,
        usn: s.student_id_number || "",
        action: "ASSIGNED",
        previous_counselor_id: null,
        previous_counselor_name: null,
        counselor_id: counselor.id,
        counselor_name: counselor.name,
        notes: body.notes || "Allocated by Administrator",
        created_at: nowIso(),
      });
      if (s.user_id) {
        addNotification(db, s.user_id, "general", "Student Counselor Assigned", `Your counselor has been assigned (${counselor.name}).`, "messages");
      }
    });
    saveDb(db);
    return {
      assigned_ids: assignedIds,
      skipped,
      message: assignedIds.length
        ? `Assigned ${assignedIds.length} student(s) to ${counselor.name}.`
        : "No eligible unassigned students were assigned.",
    };
  }
  if (path === "/api/assignments/admin/reassign" && method === "POST") {
    const u = requireAuth();
    if (u.role !== "admin") throw new Error("Administrator privileges required.");
    const s = db.students.find((x) => x.id === Number(body.student_id));
    if (!s) throw new Error("Student not found.");
    const targetC = db.users.find((c) => c.id === Number(body.new_counselor_id) && c.role === "counselor");
    if (!targetC) throw new Error("Target counselor not found.");
    if (s.assigned_counselor_id === targetC.id) throw new Error("Student is already assigned to this counselor.");
    const prevId = s.assigned_counselor_id || null;
    const prevName = s.assigned_counselor_name || null;
    s.assigned_counselor_id = targetC.id;
    s.assigned_counselor_name = targetC.name;
    s.assignment_status = "Assigned";
    db.assignmentHistory.unshift({
      id: nextId(db),
      student_id: s.id,
      student_name: s.name,
      usn: s.student_id_number || "",
      action: prevId ? "REASSIGNED" : "ASSIGNED",
      previous_counselor_id: prevId,
      previous_counselor_name: prevName,
      counselor_id: targetC.id,
      counselor_name: targetC.name,
      notes: (body.notes || "").trim() || `Assigned to ${targetC.name}`,
      created_at: nowIso(),
    });
    if (s.user_id) {
      addNotification(db, s.user_id, "general", "Student Counselor Updated", `Your assigned counselor is now ${targetC.name}.`, "messages");
    }
    addNotification(db, targetC.id, "general", "New Student Assigned", `${s.name} (${s.student_id_number}) has been assigned to you.`, "counselor:my-students");
    saveDb(db);
    return studentSummaryRow(db, s);
  }
  m = path.match(/^\/api\/assignments\/students\/(\d+)\/unassign$/);
  if (m && method === "POST") {
    const u = requireAuth();
    const sid = Number(m[1]);
    const s = db.students.find((x) => x.id === sid);
    if (!s) throw new Error("Student not found.");
    if (u.role !== "admin" && s.assigned_counselor_id !== u.id) {
      const err = new Error("Only an administrator or the currently assigned counselor can remove this assignment.");
      err.status = 403;
      throw err;
    }
    if (!s.assigned_counselor_id) throw new Error("Student is already unassigned.");
    const prevId = s.assigned_counselor_id;
    const prevName = s.assigned_counselor_name || null;
    s.assigned_counselor_id = null;
    s.assigned_counselor_name = null;
    s.assignment_status = "Unassigned";
    db.assignmentHistory.unshift({
      id: nextId(db),
      student_id: s.id,
      student_name: s.name,
      usn: s.student_id_number || "",
      action: "UNASSIGNED",
      previous_counselor_id: prevId,
      previous_counselor_name: prevName,
      counselor_id: null,
      counselor_name: null,
      notes: (body?.notes || "").trim() || "Released back to Unassigned pool.",
      created_at: nowIso(),
    });
    if (s.user_id) {
      addNotification(db, s.user_id, "general", "Counselor Assignment Updated", "Your counselor allocation is currently pending reassignment.", "dashboard");
    }
    db.liveEvents.unshift({ id: nextId(db), event_type: "student_unassigned", summary: `${s.name} returned to Unassigned pool`, created_at: nowIso() });
    saveDb(db);
    return studentSummaryRow(db, s);
  }
  if (path === "/api/assignments/requests" && method === "GET") {
    const u = requireAuth();
    const stFilter = (params.get("status") || "ALL").trim();
    return (db.assignmentRequests || [])
      .filter((r) => u.role === "admin" || r.requesting_counselor_id === u.id || r.target_counselor_id === u.id)
      .filter((r) => stFilter.toUpperCase() === "ALL" || r.status === stFilter);
  }
  if (path === "/api/assignments/requests" && method === "POST") {
    const u = requireAuth();
    const sid = Number(body.student_id);
    const s = db.students.find((x) => x.id === sid);
    if (!s) throw new Error("Student not found.");
    if (s.assigned_counselor_id !== u.id) {
      const err = new Error("You can only request reassignment or release for students currently assigned to you.");
      err.status = 403;
      throw err;
    }
    const reqType = body.request_type || "REASSIGN";
    let targetC = null;
    if (reqType === "REASSIGN") {
      if (!body.target_counselor_id) throw new Error("Select a target counselor for reassignment.");
      targetC = db.users.find((c) => c.id === Number(body.target_counselor_id) && c.role === "counselor");
      if (!targetC) throw new Error("Target counselor not found.");
      if (targetC.id === u.id) throw new Error("Target counselor must be different from current counselor.");
    }
    const req = {
      id: nextId(db),
      student_id: s.id,
      student_name: s.name,
      usn: s.student_id_number || "",
      requesting_counselor_id: u.id,
      requesting_counselor_name: u.name,
      target_counselor_id: targetC ? targetC.id : null,
      target_counselor_name: targetC ? targetC.name : null,
      request_type: reqType,
      reason: (body.reason || "").trim(),
      status: "Pending",
      created_at: nowIso(),
    };
    db.assignmentRequests.unshift(req);
    db.assignmentHistory.unshift({
      id: nextId(db),
      student_id: s.id,
      student_name: s.name,
      usn: s.student_id_number || "",
      action: "REQUESTED_REASSIGNMENT",
      previous_counselor_id: u.id,
      previous_counselor_name: u.name,
      counselor_id: targetC ? targetC.id : null,
      counselor_name: targetC ? targetC.name : null,
      notes: `${reqType}: ${req.reason}`,
      created_at: nowIso(),
    });
    db.users.filter((adm) => adm.role === "admin").forEach((adm) => {
      addNotification(db, adm.id, "general", "Pending Student Reassignment Request", `${u.name} requested ${reqType.toLowerCase()} for ${s.name}.`, "counselor:allocation");
    });
    saveDb(db);
    return req;
  }
  m = path.match(/^\/api\/assignments\/requests\/(\d+)\/review$/);
  if (m && method === "POST") {
    const u = requireAuth();
    if (u.role !== "admin") {
      const err = new Error("Administrator privileges required.");
      err.status = 403;
      throw err;
    }
    const req = (db.assignmentRequests || []).find((r) => r.id === Number(m[1]));
    if (!req) throw new Error("Assignment request not found.");
    if (req.status !== "Pending") throw new Error("This assignment request has already been reviewed.");
    const s = db.students.find((x) => x.id === Number(req.student_id));
    if (!s) throw new Error("Student not found.");

    const decision = body.decision;
    if (decision === "Approved") {
      if (req.request_type === "RELEASE") {
        const prevId = s.assigned_counselor_id || null;
        const prevName = s.assigned_counselor_name || null;
        s.assigned_counselor_id = null;
        s.assigned_counselor_name = null;
        s.assignment_status = "Unassigned";
        db.assignmentHistory.unshift({
          id: nextId(db),
          student_id: s.id,
          student_name: s.name,
          usn: s.student_id_number || "",
          action: "UNASSIGNED",
          previous_counselor_id: prevId,
          previous_counselor_name: prevName,
          counselor_id: null,
          counselor_name: null,
          notes: body.review_notes || req.reason || "Approved release",
          created_at: nowIso(),
        });
        if (s.user_id) {
          addNotification(db, s.user_id, "general", "Counselor Assignment Updated", "Your counselor allocation is currently pending reassignment.", "dashboard");
        }
      } else {
        const targetId = Number(body.target_counselor_id || req.target_counselor_id || 0);
        if (!targetId) throw new Error("Target counselor ID is required to approve a reassignment request.");
        const targetC = db.users.find((c) => c.id === targetId && c.role === "counselor");
        if (!targetC) throw new Error("Target counselor not found.");
        const prevId = s.assigned_counselor_id || null;
        const prevName = s.assigned_counselor_name || null;
        s.assigned_counselor_id = targetC.id;
        s.assigned_counselor_name = targetC.name;
        s.assignment_status = "Assigned";
        req.target_counselor_id = targetC.id;
        req.target_counselor_name = targetC.name;
        db.assignmentHistory.unshift({
          id: nextId(db),
          student_id: s.id,
          student_name: s.name,
          usn: s.student_id_number || "",
          action: "REASSIGNED",
          previous_counselor_id: prevId,
          previous_counselor_name: prevName,
          counselor_id: targetC.id,
          counselor_name: targetC.name,
          notes: body.review_notes || req.reason || `Reassigned to ${targetC.name}`,
          created_at: nowIso(),
        });
        if (s.user_id) {
          addNotification(db, s.user_id, "general", "Student Counselor Updated", `Your assigned counselor has been transferred to ${targetC.name}.`, "messages");
        }
        addNotification(db, targetC.id, "general", "New Student Transferred to You", `${s.name} (${s.student_id_number}) has been transferred to your supervision.`, "counselor:my-students");
      }
    }

    req.status = decision;
    req.reviewed_by_user_id = u.id;
    req.review_notes = (body.review_notes || "").trim() || null;
    req.reviewed_at = nowIso();

    db.assignmentHistory.unshift({
      id: nextId(db),
      student_id: s.id,
      student_name: s.name,
      usn: s.student_id_number || "",
      action: decision === "Approved" ? "REQUEST_APPROVED" : "REQUEST_REJECTED",
      previous_counselor_id: req.requesting_counselor_id || null,
      previous_counselor_name: req.requesting_counselor_name || null,
      counselor_id: req.target_counselor_id || null,
      counselor_name: req.target_counselor_name || null,
      notes: req.review_notes || decision,
      created_at: nowIso(),
    });
    if (req.requesting_counselor_id) {
      addNotification(db, req.requesting_counselor_id, "general", `Assignment Request ${decision}`, `Your request for ${s.name} was ${decision.toLowerCase()} by ${u.name}.`, "counselor:allocation");
    }
    saveDb(db);
    return req;
  }
  if (path === "/api/assignments/history" && method === "GET") {
    requireAuth();
    const sidParam = params.get("student_id");
    const limitParam = Number(params.get("limit") || 100);
    let hist = db.assignmentHistory || [];
    if (sidParam) hist = hist.filter((h) => Number(h.student_id) === Number(sidParam));
    return hist.slice(0, limitParam);
  }

  return {};
}
