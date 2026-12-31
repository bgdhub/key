import { getStore, connectLambda } from "@netlify/blobs";
import crypto from "node:crypto";

const STORE_NAME = "key-manager-store";
const KEYS_BLOB = "keys.json";

// Fallback in-memory store for local testing without Netlify Blobs
let memoryKeys = [];

async function loadKeys() {
  try {
    const store = getStore(STORE_NAME);
    const data = await store.get(KEYS_BLOB, { type: "json" });
    return Array.isArray(data) ? data : [];
  } catch {
    return memoryKeys;
  }
}

async function saveKeys(keys) {
  try {
    const store = getStore(STORE_NAME);
    await store.setJSON(KEYS_BLOB, keys);
  } catch {
    memoryKeys = keys;
  }
}

function json(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, x-admin-password",
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    },
    body: JSON.stringify(body),
  };
}

function isAuthorized(event) {
  const expected = process.env.ADMIN_PASSWORD || "admin123";
  const provided =
    event.headers?.["x-admin-password"] ||
    event.headers?.["X-Admin-Password"] ||
    "";
  return provided === expected;
}

function generateKeyCode(prefix = "TEDDY") {
  const part = () => crypto.randomBytes(2).toString("hex").toUpperCase();
  return `${prefix}-${part()}-${part()}-${part()}`;
}

export async function handler(event) {
  try { connectLambda(event); } catch {}
  if (event.httpMethod === "OPTIONS") {
    return json(204, {});
  }

  if (!isAuthorized(event)) {
    return json(401, { error: "Sai mật khẩu quản trị (ADMIN_PASSWORD)." });
  }

  const keys = await loadKeys();

  if (event.httpMethod === "GET") {
    return json(200, { keys });
  }

  let body = {};
  try {
    body = event.body ? JSON.parse(event.body) : {};
  } catch {
    return json(400, { error: "JSON không hợp lệ." });
  }

  if (event.httpMethod === "POST") {
    const code = (body.key || "").trim() || generateKeyCode(body.prefix || "TEDDY");
    if (keys.some((k) => k.key === code)) {
      return json(409, { error: "Key đã tồn tại." });
    }

    const now = Date.now();
    const durationMinutes = Number(body.durationMinutes ?? 1440);
    const isLifetime = body.lifetime === true || durationMinutes <= 0;
    const expiresAt = isLifetime ? null : now + durationMinutes * 60 * 1000;

    const newKey = {
      id: crypto.randomUUID(),
      key: code,
      note: (body.note || "").trim(),
      hwid: null,
      active: true,
      createdAt: now,
      expiresAt,
    };

    keys.unshift(newKey);
    await saveKeys(keys);
    return json(201, { key: newKey });
  }

  if (event.httpMethod === "PATCH") {
    const { id, action, addMinutes, expiresAt, active, note } = body;
    const target = keys.find((k) => k.id === id || k.key === id);
    if (!target) {
      return json(404, { error: "Không tìm thấy key." });
    }

    if (action === "add_time" && typeof addMinutes === "number") {
      const base = target.expiresAt && target.expiresAt > Date.now() ? target.expiresAt : Date.now();
      target.expiresAt = base + addMinutes * 60 * 1000;
    } else if (action === "set_lifetime") {
      target.expiresAt = null;
    } else if (expiresAt !== undefined) {
      target.expiresAt = expiresAt === null ? null : Number(expiresAt);
    }

    if (typeof active === "boolean") target.active = active;
    if (typeof note === "string") target.note = note.trim();
    if (action === "reset_hwid") target.hwid = null;

    await saveKeys(keys);
    return json(200, { key: target });
  }

  if (event.httpMethod === "DELETE") {
    const id = body.id || event.queryStringParameters?.id;
    const next = keys.filter((k) => k.id !== id && k.key !== id);
    if (next.length === keys.length) {
      return json(404, { error: "Không tìm thấy key." });
    }
    await saveKeys(next);
    return json(200, { ok: true });
  }

  return json(405, { error: "Method not allowed" });
}
