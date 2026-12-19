const crypto = require("node:crypto");
const { getApps, initializeApp, cert } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

let adminApp;
function getAdminApp() {
  if (adminApp) return adminApp;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("Firebase Admin service account is not configured.");
  const credentials = JSON.parse(raw);
  adminApp = getApps().find((app) => app.name === "apkcreator-mcp-key") ||
    initializeApp({ credential: cert(credentials) }, "apkcreator-mcp-key");
  return adminApp;
}

module.exports = async function handler(req, res) {
  res.setHeader("cache-control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("allow", "POST");
    res.status(405).json({ error: "Method not allowed." });
    return;
  }
  try {
    const header = req.headers.authorization || "";
    if (!header.startsWith("Bearer ")) {
      res.status(401).json({ error: "Sign-in required." });
      return;
    }
    const app = getAdminApp();
    const decoded = await getAuth(app).verifyIdToken(header.slice(7), true);
    const apiKey = req.body && req.body.apiKey;
    if (typeof apiKey !== "string" || !/^apk_live_[A-Za-z0-9_-]{40,}$/.test(apiKey)) {
      res.status(400).json({ error: "Invalid API key format." });
      return;
    }
    const keyHash = crypto.createHash("sha256").update(apiKey, "utf8").digest("hex");
    const db = getFirestore(app);
    const currentRef = db.collection("users").doc(decoded.uid).collection("mcpKeys").doc("current");
    const current = await currentRef.get();
    const batch = db.batch();
    const previousHash = current.exists ? current.data()?.keyHash : null;
    if (previousHash && previousHash !== keyHash) {
      batch.delete(db.collection("mcpApiKeys").doc(previousHash));
    }
    batch.set(currentRef, { keyHash, createdAt: FieldValue.serverTimestamp() });
    batch.set(db.collection("mcpApiKeys").doc(keyHash), {
      uid: decoded.uid,
      createdAt: FieldValue.serverTimestamp()
    });
    await batch.commit();
    res.status(200).json({ ok: true });
  } catch (error) {
    console.error("[mcp-key]", error.message);
    const status = error.code === "auth/id-token-expired" || error.code === "auth/argument-error" ? 401 : 500;
    res.status(status).json({ error: status === 401 ? "Your sign-in expired. Please sign in again." : "Could not save API key. Please try again." });
  }
};
