import { getStore, connectLambda } from "@netlify/blobs";

const STORE_NAME = "key-manager-store";
const KEYS_BLOB = "keys.json";

async function loadKeys() {
  try {
    const store = getStore(STORE_NAME);
    const data = await store.get(KEYS_BLOB, { type: "json" });
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

async function saveKeys(keys) {
  try {
    const store = getStore(STORE_NAME);
    await store.setJSON(KEYS_BLOB, keys);
  } catch {
    // ignore in local fallback
  }
}

function json(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
    body: JSON.stringify(body),
  };
}

export async function handler(event) {
  try { connectLambda(event); } catch {}
  const keyCode = (event.queryStringParameters?.key || "").trim();
  const hwid = (event.queryStringParameters?.hwid || "").trim();

  if (!keyCode) {
    return json(400, { valid: false, reason: "missing_key" });
  }

  const keys = await loadKeys();
  const found = keys.find((k) => k.key === keyCode);

  if (!found) {
    return json(404, { valid: false, reason: "not_found" });
  }
  if (!found.active) {
    return json(403, { valid: false, reason: "disabled" });
  }
  if (found.expiresAt && Date.now() > found.expiresAt) {
    return json(403, { valid: false, reason: "expired", expiresAt: found.expiresAt });
  }

  if (hwid) {
    if (!found.hwid) {
      found.hwid = hwid;
      await saveKeys(keys);
    } else if (found.hwid !== hwid) {
      return json(403, { valid: false, reason: "hwid_mismatch" });
    }
  }

  return json(200, {
    valid: true,
    expiresAt: found.expiresAt,
    note: found.note,
  });
}
