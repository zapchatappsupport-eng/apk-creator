import {createServer} from "node:http";
import {randomUUID, timingSafeEqual} from "node:crypto";
import {z} from "zod";

const PORT = Number(process.env.PORT || 3000);
const API_SECRET = process.env.API_SECRET || "";
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || "";
const GITHUB_REPOSITORY = process.env.GITHUB_REPOSITORY || "zapchatappsupport-eng/apk-creator";
const GITHUB_WORKFLOW_FILE = process.env.GITHUB_WORKFLOW_FILE || "build.yml";
const GITHUB_REF = process.env.GITHUB_REF || "main";
const CORS_ORIGIN = process.env.CORS_ORIGIN || "";

const configSchema = z.object({
  source: z.object({type:z.enum(["zip","html","url"]),value:z.string().min(1).max(4096)}).strict(),
  app: z.object({
    name:z.string().min(1).max(50), logo:z.string().max(4096).default(""),
    packageName:z.string().max(255).default(""),
    versionName:z.string().regex(/^[0-9A-Za-z][0-9A-Za-z._+-]{0,31}$/).default("1.0.0"),
    versionCode:z.number().int().min(1).max(2100000000).default(1),
    minSdk:z.literal(23).default(23)
  }).strict(),
  splash:z.object({mode:z.enum(["off","default","custom"]).default("default"),image:z.string().max(4096).nullable().default(null)}).strict(),
  bars:z.object({
    mode:z.enum(["color","fullscreen","fullscreen-nav","match-app"]).default("color"),
    top:z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#000000"),
    bottom:z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#000000")
  }).strict(),
  notifications:z.object({enabled:z.boolean().default(false)}).strict(),
  permissions:z.array(z.enum(["notifications","camera","microphone","location","storage"])).max(5).default([])
}).strict();

const rate = new Map();
function send(res, status, data, extra={}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {"content-type":"application/json; charset=utf-8","cache-control":"no-store",...extra});
  res.end(body);
}
function safeEqual(a,b) {
  const aa=Buffer.from(a); const bb=Buffer.from(b);
  return aa.length===bb.length && timingSafeEqual(aa,bb);
}
function authorized(req) {
  const header=req.headers.authorization || "";
  return API_SECRET.length>=32 && header.startsWith("Bearer ") && safeEqual(header.slice(7),API_SECRET);
}
function allowedOrigin(req,res) {
  const origin=req.headers.origin;
  if (!origin) return true;
  if (!CORS_ORIGIN || origin!==CORS_ORIGIN) return false;
  res.setHeader("access-control-allow-origin",CORS_ORIGIN);
  res.setHeader("vary","Origin");
  res.setHeader("access-control-allow-headers","authorization, content-type");
  res.setHeader("access-control-allow-methods","GET, POST, OPTIONS");
  return true;
}
async function readJson(req, max=64*1024) {
  const chunks=[]; let size=0;
  for await (const chunk of req) {
    size+=chunk.length;
    if(size>max) throw Object.assign(new Error("Request body is too large."),{status:413});
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error("Request body must be valid JSON."),{status:400}); }
}
function validateRepoPath(value,label) {
  if (!value) return;
  if (value.startsWith("/") || value.includes("\\") || value.split("/").some(p=>p===".." || p===".")) {
    throw Object.assign(new Error(label+" must be a repository-relative path without traversal segments."),{status:400});
  }
}
async function github(url, options={}) {
  const response=await fetch(url,{
    ...options,
    headers:{
      accept:"application/vnd.github+json",
      authorization:"Bearer "+GITHUB_TOKEN,
      "x-github-api-version":"2022-11-28",
      ...(options.headers||{})
    },
    signal:AbortSignal.timeout(15000)
  });
  if(!response.ok) {
    const detail=await response.text().catch(()=>"");
    const error=new Error("GitHub API returned "+response.status+(detail ? ": "+detail.slice(0,300) : ""));
    error.status=response.status===401||response.status===403?502:502;
    throw error;
  }
  if(response.status===204) return null;
  return response.json();
}
function rateLimit(req) {
  const key=req.socket.remoteAddress || "unknown";
  const now=Date.now(); const old=rate.get(key);
  if(!old || now-old.start>60000) { rate.set(key,{start:now,count:1}); return true; }
  old.count+=1; return old.count<=10;
}
async function getRun(requestId) {
  const url="https://api.github.com/repos/"+GITHUB_REPOSITORY+"/actions/workflows/"+encodeURIComponent(GITHUB_WORKFLOW_FILE)+"/runs?event=workflow_dispatch&branch="+encodeURIComponent(GITHUB_REF)+"&per_page=100";
  const data=await github(url);
  const run=data.workflow_runs?.find(item=>item.display_title==="APK build / "+requestId);
  if(!run) return {requestId,status:"queued",message:"Workflow dispatch accepted; GitHub Actions is creating the run."};
  let artifactUrl=null;
  if(run.status==="completed" && run.conclusion==="success") {
    const artifacts=await github("https://api.github.com/repos/"+GITHUB_REPOSITORY+"/actions/runs/"+run.id+"/artifacts");
    artifactUrl=artifacts.artifacts?.find(a=>a.name==="apk-creator-apk" && !a.expired)?.archive_download_url || null;
  }
  return {
    requestId,runId:run.id,status:run.status,conclusion:run.conclusion || null,
    url:run.html_url,artifactUrl
  };
}

const server=createServer(async(req,res)=>{
  try {
    if(!allowedOrigin(req,res)) return send(res,403,{error:"Origin not allowed."});
    if(req.method==="OPTIONS") { res.writeHead(204); return res.end(); }
    const url=new URL(req.url || "/", "http://localhost");
    if(req.method==="GET" && url.pathname==="/health") return send(res,200,{ok:true,service:"apk-creator-api"});
    if(!authorized(req)) return send(res,401,{error:"Unauthorized."});
    if(req.method==="POST" && url.pathname==="/api/build") {
      if(!rateLimit(req)) return send(res,429,{error:"Too many build requests. Try again later."});
      if(!GITHUB_TOKEN) return send(res,503,{error:"Backend is missing GITHUB_TOKEN."});
      const body=await readJson(req);
      const parsed=configSchema.safeParse(body?.config);
      if(!parsed.success) return send(res,400,{error:"Invalid build config.",details:parsed.error.issues.map(i=>({path:i.path.join("."),message:i.message}))});
      const config=parsed.data;
      if(config.source.type==="url") {
        try { const u=new URL(config.source.value); if(!["http:","https:"].includes(u.protocol)||u.username||u.password) throw new Error(); }
        catch { return send(res,400,{error:"source.value must be a valid HTTP(S) URL without credentials."}); }
      } else validateRepoPath(config.source.value,"source.value");
      if(config.app.logo) validateRepoPath(config.app.logo,"app.logo");
      if(config.splash.image) validateRepoPath(config.splash.image,"splash.image");
      const json=JSON.stringify(config);
      if(Buffer.byteLength(json)>30000) return send(res,413,{error:"Build config exceeds the 30 KB API limit."});
      const requestId=randomUUID();
      const encoded=Buffer.from(json,"utf8").toString("base64");
      await github("https://api.github.com/repos/"+GITHUB_REPOSITORY+"/actions/workflows/"+encodeURIComponent(GITHUB_WORKFLOW_FILE)+"/dispatches",{
        method:"POST",
        headers:{"content-type":"application/json"},
        body:JSON.stringify({ref:GITHUB_REF,inputs:{config:"build-config.json",config_json_base64:encoded,request_id:requestId}})
      });
      return send(res,202,{requestId,status:"queued",statusUrl:"/api/build/"+requestId,message:"Build request accepted."});
    }
    const match=req.method==="GET" && url.pathname.match(/^\/api\/build\/([0-9a-f-]{36})$/i);
    if(match) {
      if(!GITHUB_TOKEN) return send(res,503,{error:"Backend is missing GITHUB_TOKEN."});
      const result=await getRun(match[1]);
      return send(res,200,result);
    }
    return send(res,404,{error:"Not found."});
  } catch(error) {
    const status=Number(error?.status)||500;
    const message=status>=500 ? "Backend request failed. Check server logs and GitHub token permissions." : error.message;
    console.error("[api]",error);
    return send(res,status,{error:message});
  }
});
if(API_SECRET.length<32) console.warn("API_SECRET is missing or shorter than 32 characters; authenticated routes will reject requests.");
if(!GITHUB_TOKEN) console.warn("GITHUB_TOKEN is not configured; build routes will be unavailable.");
server.listen(PORT,"0.0.0.0",()=>console.log("APK Creator API listening on port "+PORT));
