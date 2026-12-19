const crypto = require("node:crypto");
const { getApps, initializeApp, cert } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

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
  const keyHash = hashKey(key);
  const snap = await firestore().collection("mcpApiKeys").doc(keyHash).get();
  if (!snap.exists || !snap.data()?.uid) return null;
  return { uid: snap.data().uid };
}

function encryptionKey() {
  const raw = process.env.FIREBASE_CREDENTIALS_ENCRYPTION_KEY || "";
  if (!/^[a-f0-9]{64}$/i.test(raw)) throw new Error("FIREBASE_CREDENTIALS_ENCRYPTION_KEY must be set to a 64-character hex key.");
  return Buffer.from(raw, "hex");
}
function encryptCredentials(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: encrypted.toString("base64") };
}
function decryptCredentials(value) {
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(value.iv, "base64"));
  decipher.setAuthTag(Buffer.from(value.tag, "base64"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(value.data, "base64")), decipher.final()]).toString("utf8"));
}
function firebaseAppName(uid, packageName) {
  return "user-fcm-" + crypto.createHash("sha256").update(uid + ":" + packageName).digest("hex").slice(0, 24);
}
function topicFor(packageName) { return "apk_" + packageName.replace(/\./g, "_"); }
async function readJsonBody(req, max = 1024 * 1024) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk.toString("utf8");
    if (raw.length > max) throw new Error("Request body is too large.");
  }
  try { return JSON.parse(raw || "{}"); } catch { throw new Error("Invalid JSON request body."); }
}
async function saveFirebaseCredentials(uid, body) {
  const packageName = String(body.packageName || "");
  const account = body.serviceAccount;
  const googleServices = body.googleServices;
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,5}$/.test(packageName)) throw new Error("A valid Android package name is required.");
  if (!account || typeof account !== "object" || !account.project_id || !account.client_email || !account.private_key) throw new Error("The uploaded file must be a Firebase Service Account JSON.");
  const clientMatches = (googleServices?.client || []).some(x => x.client_info?.android_client_info?.package_name === packageName);
  if (!googleServices?.project_info?.project_id || googleServices.project_info.project_id !== account.project_id || !clientMatches) throw new Error("The Service Account JSON and google-services.json must belong to the same Firebase project and Android package.");
  const appName = "verify-" + crypto.randomUUID();
  const app = initializeApp({ credential: cert(account) }, appName);
  try {
    await getMessaging(app).send({
      topic: topicFor(packageName),
      data: { apkCreatorVerification: "true" }
    }, true);
  } finally {
    await app.delete();
  }
  const encryptedCredential = encryptCredentials(account);
  await firestore().collection("users").doc(uid).collection("firebaseApps").doc(crypto.createHash("sha256").update(packageName).digest("hex")).set({
    packageName, projectId: account.project_id, encryptedCredential, updatedAt: new Date().toISOString()
  }, { merge: true });
  return { ok: true, packageName, projectId: account.project_id, verified: true };
}
async function sendUserPush(uid, body) {
  const packageName = String(body.packageName || "");
  const title = String(body.title || "").trim().slice(0, 100);
  const message = String(body.message || body.body || "").trim().slice(0, 500);
  const imageUrl = body.imageUrl ? String(body.imageUrl) : "";
  const sound = body.sound === "silent" ? "silent" : "default";
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,5}$/.test(packageName) || !title || !message) throw new Error("packageName, title and message are required.");
  if (imageUrl && new URL(imageUrl).protocol !== "https:") throw new Error("Notification image must use HTTPS.");
  const docId = crypto.createHash("sha256").update(packageName).digest("hex");
  const snap = await firestore().collection("users").doc(uid).collection("firebaseApps").doc(docId).get();
  if (!snap.exists) throw new Error("Upload and verify this app's Firebase Service Account JSON first.");
  const account = decryptCredentials(snap.data().encryptedCredential);
  const appName = firebaseAppName(uid, packageName);
  const app = getApps().find(x => x.name === appName) || initializeApp({ credential: cert(account) }, appName);
  const notification = { title, body: message };
  if (imageUrl) notification.imageUrl = imageUrl;
  const messageId = await getMessaging(app).send({
    topic: topicFor(packageName),
    notification,
    data: { packageName, title, body: message, sound },
    android: { priority: "high", notification: { channelId: sound === "silent" ? "apk_creator_silent" : "apk_creator_default" } }
  });
  return { ok: true, packageName, messageId, target: "all subscribed devices for this app" };
}
async function listFirebaseApps(uid) {
  const snap = await firestore().collection("users").doc(uid).collection("firebaseApps").get();
  return snap.docs.map(d => ({ packageName: d.data().packageName, projectId: d.data().projectId, verified: true, updatedAt: d.data().updatedAt }));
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
    if (!identity) return send(res, 401, { error: "Invalid or missing API key. Generate a key in your APK Creator account." });
    const action = new URL(req.url, "https://local").searchParams.get("action");
    if (action === "registerFirebaseCredentials" || action === "sendPush" || action === "listFirebaseApps") {
      const body = action === "listFirebaseApps" ? {} : await readJsonBody(req);
      if (action === "registerFirebaseCredentials") return send(res, 200, await saveFirebaseCredentials(identity.uid, body));
      if (action === "sendPush") return send(res, 200, await sendUserPush(identity.uid, body));
      return send(res, 200, { apps: await listFirebaseApps(identity.uid) });
    }
    if (action === "verify") {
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
      if (tool === "list_registered_apps") return send(res, 200, { jsonrpc: "2.0", id: message.id ?? null, result: { content: [{ type: "text", text: JSON.stringify(await listFirebaseApps(identity.uid)) }], structuredContent: { apps: await listFirebaseApps(identity.uid) } } });
      if (tool === "send_push_notification") {
        try { const result = await sendUserPush(identity.uid, args); return send(res, 200, { jsonrpc: "2.0", id: message.id ?? null, result: { content: [{ type: "text", text: "Notification sent to " + result.packageName }], structuredContent: result } }); }
        catch (e) { return send(res, 200, { jsonrpc: "2.0", id: message.id ?? null, result: { isError: true, content: [{ type: "text", text: e.message }] } }); }
      }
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
    if (message.method === "tools/list" && payload.result?.tools) {
      payload.result.tools.push(
        { name: "list_registered_apps", description: "List Android apps whose Firebase push credentials are registered to your APK Creator account.", inputSchema: { type: "object", properties: {} } },
        { name: "send_push_notification", description: "Send a push notification to devices subscribed to one of your registered APK Creator apps. Requires verified Firebase Service Account credentials.", inputSchema: { type: "object", properties: { packageName: { type: "string" }, title: { type: "string" }, message: { type: "string" }, imageUrl: { type: "string" }, sound: { type: "string", enum: ["default", "silent"] } }, required: ["packageName", "title", "message"] } }
      );
    }
    if (message.method === "tools/call" && message.params?.name === "create_apk_build" && payload.result?.structuredContent?.requestId) {
      const job = payload.result.structuredContent;
      const cfg = message.params.arguments?.config || {};
      await firestore().collection("users").doc(identity.uid).collection("projects").doc(job.requestId).set({
        requestId: job.requestId,
        name: cfg.app?.name || "APK build",
        packageName: cfg.app?.packageName || "",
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
