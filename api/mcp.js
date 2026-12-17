const crypto = require("node:crypto");
const { getApps, initializeApp, cert } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");

let db;
function firestore() {
  if (db) return db;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON is not configured on the MCP service.");
  const serviceAccount = JSON.parse(raw);
  const app = getApps().find((item) => item.name === "apkcreator-mcp") ||
    initializeApp({ credential: cert(serviceAccount) }, "apkcreator-mcp");
  db = getFirestore(app);
  return db;
}
function send(res, status, value, type = "application/json; charset=utf-8") {
  res.statusCode = status;
  res.setHeader("content-type", type);
  res.setHeader("cache-control", "no-store");
  res.end(type.startsWith("application/json") ? JSON.stringify(value) : value);
}
function hashKey(key) {
  return crypto.createHash("sha256").update(key, "utf8").digest("hex");
}
async function authenticate(req) {
  const header = req.headers.authorization || "";
  const key = header.startsWith("Bearer ") ? header.slice(7) : (req.headers["x-api-key"] || "");
  if (typeof key !== "string" || !key.startsWith("apk_live_") || key.length < 40) return null;
  const snap = await firestore().collectionGroup("mcpKeys").where("keyHash", "==", hashKey(key)).limit(1).get();
  if (snap.empty) return null;
  const ref = snap.docs[0].ref;
  return { uid: ref.parent.parent.id, keyRef: ref };
}
const CONNECT_PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect The APK Creator</title><style>
*{box-sizing:border-box}body{margin:0;background:#0d1523;color:#f4f7fb;font:16px system-ui;display:grid;min-height:100vh;place-items:center;padding:20px}.card{width:min(100%,440px);background:#192436;border:1px solid #34445d;border-radius:20px;padding:26px}h1{font-size:24px;margin:0 0 8px}p{color:#b3c1d5;line-height:1.5}input{width:100%;padding:14px;border-radius:10px;border:1px solid #52627a;background:#0d1523;color:white;font-size:15px;margin:12px 0}button{width:100%;padding:14px;border:0;border-radius:10px;background:#2563eb;color:white;font-weight:700;font-size:15px}#result{margin-top:14px;white-space:pre-wrap;font-size:14px;color:#a8d5ff}
</style></head><body><main class="card"><h1>Connect The APK Creator</h1><p>Paste the API key generated inside your The APK Creator Android app. Your key connects this AI client to your own account.</p><input id="key" type="password" autocomplete="off" placeholder="apk_live_…"><button id="verify">Verify API key</button><div id="result"></div><p>Keep your API key private. Regenerating it revokes the previous key.</p></main><script>
const key=document.getElementById('key'),result=document.getElementById('result');
document.getElementById('verify').onclick=async()=>{const value=key.value.trim();if(!value){result.textContent='Enter your API key.';return}result.textContent='Verifying…';try{const r=await fetch('/mcp?action=verify',{method:'POST',headers:{Authorization:'Bearer '+value}});const d=await r.json();if(!r.ok)throw new Error(d.error||'Verification failed');result.textContent='API key verified. Use this same key as Bearer authentication in your MCP connector.';sessionStorage.setItem('apkcreator_mcp_key',value)}catch(e){result.textContent=e.message}};
</script></body></html>`;

module.exports = async function handler(req, res) {
  try {
    if (req.method === "OPTIONS") {
      res.setHeader("access-control-allow-origin", "*");
      res.setHeader("access-control-allow-headers", "authorization, content-type, x-api-key");
      res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
      return send(res, 204, {});
    }
    if (req.method === "GET") return send(res, 200, CONNECT_PAGE, "text/html; charset=utf-8");
    if (req.method !== "POST") return send(res, 405, { error: "Method not allowed." });
    const identity = await authenticate(req);
    if (!identity) { res.setHeader("www-authenticate", "Bearer realm=\"The APK Creator MCP\""); return send(res, 401, { error: "Invalid or missing API key. Generate a key in your APK Creator account." }); }
    if (new URL(req.url, "https://local").searchParams.get("action") === "verify") {
      return send(res, 200, { ok: true, message: "API key verified." });
    }
    let raw = "";
    for await (const chunk of req) {
      raw += chunk.toString("utf8");
      if (raw.length > 65536) return send(res, 413, { error: "MCP request is too large." });
    }
    let message;
    try { message = JSON.parse(raw); } catch { return send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON." } }); }
    if (message.method === "tools/call") {
      const tool = message.params && message.params.name;
      const args = message.params && message.params.arguments || {};
      const requestId = String(args.requestId || "");
      if (tool === "get_build_status" || tool === "get_apk_download") {
        if (!/^[0-9a-f-]{36}$/i.test(requestId)) return send(res, 200, { jsonrpc: "2.0", id: message.id ?? null, error: { code: -32602, message: "Invalid requestId." } });
        const owned = await firestore().collection("users").doc(identity.uid).collection("projects").doc(requestId).get();
        if (!owned.exists) return send(res, 200, { jsonrpc: "2.0", id: message.id ?? null, error: { code: -32001, message: "This build does not belong to your account." } });
      }
    }
    const backend = (process.env.APK_CREATOR_BACKEND_URL || "").replace(/\/$/, "");
    if (!backend) return send(res, 503, { jsonrpc: "2.0", id: message.id ?? null, error: { code: -32000, message: "APK_CREATOR_BACKEND_URL is not configured." } });
    const proxySecret = process.env.MCP_PROXY_SECRET || "";
    if (proxySecret.length < 32) return send(res, 503, { jsonrpc: "2.0", id: message.id ?? null, error: { code: -32000, message: "MCP_PROXY_SECRET is not configured." } });
    const upstream = await fetch(backend + "/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + proxySecret },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(60000)
    });
    const payload = await upstream.json();
    if (message.method === "tools/call" && message.params?.name === "create_apk_build" && payload.result?.structuredContent?.requestId) {
      const job = payload.result.structuredContent;
      const cfg = message.params.arguments?.config || {};
      await firestore().collection("users").doc(identity.uid).collection("projects").doc(job.requestId).set({
        requestId: job.requestId,
        name: cfg.app?.name || "APK build",
        state: job.status || "queued",
        createdAt: new Date().toISOString(),
        source: cfg.source?.type || "unknown",
        via: "mcp"
      });
    }
    return send(res, upstream.status, payload);
  } catch (error) {
    console.error("[mcp]", error.message);
    return send(res, 500, { error: "MCP request failed. Check server configuration." });
  }
};
module.exports.config = { api: { bodyParser: false } };
