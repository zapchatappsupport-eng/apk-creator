module.exports = function handler(req, res) {
  res.setHeader("cache-control", "no-store");
  res.setHeader("content-type", "application/json; charset=utf-8");
  if (req.method !== "GET") {
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: "Method not allowed." }));
  }
  const backendUrl = (process.env.APK_CREATOR_BACKEND_URL || "").replace(/\/$/, "");
  if (!backendUrl || !/^https:\/\//i.test(backendUrl)) {
    res.statusCode = 503;
    return res.end(JSON.stringify({ error: "APK Creator backend is not configured yet." }));
  }
  res.statusCode = 200;
  res.end(JSON.stringify({ backendUrl }));
};
