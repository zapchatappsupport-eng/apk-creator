import {createServer} from "node:http";
import {randomUUID,timingSafeEqual} from "node:crypto";
import {createReadStream,createWriteStream} from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {performance} from "node:perf_hooks";
import {Readable,Transform} from "node:stream";
import {pipeline} from "node:stream/promises";
import Busboy from "busboy";
import yauzl from "yauzl";
import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import {z} from "zod";

const MiB=1024*1024;
const PORT=Number(process.env.PORT||3000), API_SECRET=process.env.API_SECRET||"", MCP_PROXY_SECRET=process.env.MCP_PROXY_SECRET||"", GITHUB_TOKEN=process.env.GITHUB_TOKEN||"";
let fcmMessaging=null;
try {
 const raw=process.env.FIREBASE_SERVICE_ACCOUNT_JSON||"";
 if(raw){
  const credentials=JSON.parse(raw);
  const app=getApps().find(x=>x.name==="apkcreator")||initializeApp({credential:cert(credentials)}, "apkcreator");
  fcmMessaging=getMessaging(app);
 }
} catch(e) { console.warn("Firebase Admin push is not configured correctly; build push notifications are disabled."); }
async function sendBuildPush(job,state){
 if(!fcmMessaging||!job.fcmToken)return;
 const completed=state==="completed";
 try {
  await fcmMessaging.send({token:job.fcmToken,notification:{
   title:completed?"Your APK is ready":"APK build failed",
   body:completed?"Your build has completed. Tap to download your APK.":"Your build could not be completed. Open The APK Creator to review it."
  },data:{requestId:job.id,status:state,downloadUrl:job.downloadUrl||""}});
 } catch(e) { console.error("[push] Could not send build notification:",e.message); }
}
const REPO=process.env.GITHUB_REPOSITORY||"zapchatappsupport-eng/apk-creator", WORKFLOW=process.env.GITHUB_WORKFLOW_FILE||"build.yml", REF=process.env.GITHUB_REF||"main";
const CORS_ORIGINS=(process.env.CORS_ORIGIN||"").split(",").map(x=>x.trim()).filter(Boolean);
const MAX_UPLOAD_MB=Number(process.env.MAX_UPLOAD_MB||50),MAX_LOGO_MB=Number(process.env.MAX_LOGO_MB||5);
const MAX_UNZIPPED_MB=Number(process.env.MAX_UNZIPPED_MB||2048),MAX_ZIP_FILES=Number(process.env.MAX_ZIP_FILES||20000);
const MAX_CONCURRENT_BUILDS=Number(process.env.MAX_CONCURRENT_BUILDS||3),MAX_REQUESTS_PER_MINUTE=Number(process.env.MAX_REQUESTS_PER_MINUTE||10),MAX_BUILDS_PER_IP_PER_DAY=Number(process.env.MAX_BUILDS_PER_IP_PER_DAY||10),MAX_STATUS_REQUESTS_PER_MINUTE=Number(process.env.MAX_STATUS_REQUESTS_PER_MINUTE||120);
const MAX_UPLOAD=MAX_UPLOAD_MB*MiB,MAX_LOGO=MAX_LOGO_MB*MiB,MAX_UNZIPPED=MAX_UNZIPPED_MB*MiB;
if(!Number.isSafeInteger(MAX_UPLOAD)||MAX_UPLOAD<=0||!Number.isSafeInteger(MAX_LOGO)||MAX_LOGO<=0||!Number.isSafeInteger(MAX_UNZIPPED)||MAX_UNZIPPED<=0||!Number.isSafeInteger(MAX_ZIP_FILES)||MAX_ZIP_FILES<=0||!Number.isSafeInteger(MAX_CONCURRENT_BUILDS)||MAX_CONCURRENT_BUILDS<1||MAX_CONCURRENT_BUILDS>20||!Number.isSafeInteger(MAX_REQUESTS_PER_MINUTE)||MAX_REQUESTS_PER_MINUTE<1||!Number.isSafeInteger(MAX_BUILDS_PER_IP_PER_DAY)||MAX_BUILDS_PER_IP_PER_DAY<1||!Number.isSafeInteger(MAX_STATUS_REQUESTS_PER_MINUTE)||MAX_STATUS_REQUESTS_PER_MINUTE<1)throw new Error("Limit environment variables must be positive safe integers; MAX_CONCURRENT_BUILDS must be 1–20.");
const schema=z.object({
 source:z.object({type:z.enum(["zip","html","url"]),value:z.string().min(1).max(4096)}).strict(),
 app:z.object({name:z.string().min(1).max(50),logo:z.string().max(4096).default(""),packageName:z.string().max(255).default(""),versionName:z.string().regex(/^[0-9A-Za-z][0-9A-Za-z._+-]{0,31}$/).default("1.0.0"),versionCode:z.number().int().min(1).max(2100000000).default(1),minSdk:z.literal(23).default(23)}).strict(),
 splash:z.object({mode:z.enum(["off","default","custom"]).default("default"),image:z.string().max(4096).nullable().default(null)}).strict(),
 bars:z.object({mode:z.enum(["color","fullscreen","fullscreen-nav","match-app"]).default("color"),top:z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#000000"),bottom:z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#000000")}).strict(),
 notifications:z.object({enabled:z.boolean().default(false),googleServicesFile:z.string().max(4096).default("")}).strict(),permissions:z.array(z.enum(["notifications","camera","microphone","location","storage"])).max(5).default([])
}).strict();
const rates=new Map(),statusRates=new Map(),dailyBuilds=new Map(),queue=[],jobs=new Map();let activeCount=0;
function send(res,status,data,headers={}){res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...headers});res.end(JSON.stringify(data));}
function auth(req){const h=req.headers.authorization||"",a=Buffer.from(h.startsWith("Bearer ")?h.slice(7):""),b=Buffer.from(API_SECRET);return API_SECRET.length>=32&&a.length===b.length&&timingSafeEqual(a,b);}
function mcpProxyAuth(req){const h=req.headers.authorization||"",a=Buffer.from(h.startsWith("Bearer ")?h.slice(7):""),b=Buffer.from(MCP_PROXY_SECRET);return MCP_PROXY_SECRET.length>=32&&a.length===b.length&&timingSafeEqual(a,b);}
function clientIp(req){const forwarded=req.headers["x-forwarded-for"];const chain=typeof forwarded==="string"?forwarded.split(",").map(x=>x.trim()).filter(Boolean):[];return chain.at(-1)||req.socket.remoteAddress||"unknown";}
function cors(req,res){const o=req.headers.origin;if(!o)return true;let sameOrigin=false;try{sameOrigin=new URL(o).host===req.headers.host;}catch{}if(sameOrigin)return true;if(!CORS_ORIGINS.includes(o))return false;res.setHeader("access-control-allow-origin",o);res.setHeader("vary","Origin");res.setHeader("access-control-allow-headers","content-type, authorization");res.setHeader("access-control-allow-methods","GET, POST, OPTIONS");res.setHeader("access-control-max-age","600");return true;}
function rate(req){const k=clientIp(req),n=Date.now(),v=rates.get(k);if(rates.size>5000){for(const [ip,entry] of rates)if(n-entry.t>60000)rates.delete(ip);}if(!v||n-v.t>60000){rates.set(k,{t:n,c:1});return true;}v.c++;return v.c<=MAX_REQUESTS_PER_MINUTE;}
function statusRate(req){const k=clientIp(req),n=Date.now(),v=statusRates.get(k);if(statusRates.size>5000){for(const [ip,entry] of statusRates)if(n-entry.t>60000)statusRates.delete(ip);}if(!v||n-v.t>60000){statusRates.set(k,{t:n,c:1});return true;}v.c++;return v.c<=MAX_STATUS_REQUESTS_PER_MINUTE;}
function dailyLimitReached(req){const ip=clientIp(req),day=new Date().toISOString().slice(0,10),key=ip+"|"+day,count=dailyBuilds.get(key)||0;if(dailyBuilds.size>10000){for(const k of dailyBuilds.keys())if(!k.endsWith("|"+day))dailyBuilds.delete(k);}if(count>=MAX_BUILDS_PER_IP_PER_DAY)return true;dailyBuilds.set(key,count+1);return false;}
async function gh(apiPath,opts={}){const r=await fetch("https://api.github.com/repos/"+REPO+apiPath,{...opts,headers:{accept:"application/vnd.github+json",authorization:"Bearer "+GITHUB_TOKEN,"x-github-api-version":"2022-11-28",...(opts.headers||{})},signal:opts.signal||AbortSignal.timeout(30000)});if(!r.ok){const d=await r.text();throw new Error("GitHub API "+r.status+": "+d.slice(0,400));}return r.status===204?null:r.json();}
async function read(req,limit=64*1024){const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>limit)throw Object.assign(new Error("JSON request body exceeds 64 KiB."),{status:413});chunks.push(c);}return Buffer.concat(chunks);}
function safeRelative(p){return p&&!p.startsWith("/")&&!p.includes("\\")&&!p.split("/").some(x=>x===".."||x===".");}
function imageKind(head){if(head.length>=8&&head.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return "png";if(head.length>=3&&head[0]===255&&head[1]===216&&head[2]===255)return "jpg";return null;}
async function headOf(file,max=512){const h=await fs.open(file,"r");try{const b=Buffer.alloc(max);const {bytesRead}=await h.read(b,0,b.length,0);return b.subarray(0,bytesRead);}finally{await h.close();}}
function validateZip(file){return new Promise((resolve,reject)=>{yauzl.open(file,{lazyEntries:true,decodeStrings:true,validateEntrySizes:true},(err,zip)=>{if(err||!zip){reject(Object.assign(new Error("Uploaded ZIP is invalid."),{status:400}));return;}let count=0,total=0,index=false,done=false;const fail=e=>{if(done)return;done=true;zip.close();reject(Object.assign(e,{status:e.status||400}));};zip.on("error",fail);zip.on("end",()=>{if(done)return;done=true;if(!index)return reject(Object.assign(new Error("ZIP must contain index.html at its root or inside one top-level folder."),{status:400}));resolve();});zip.on("entry",entry=>{if(done)return;count++;if(count>MAX_ZIP_FILES){fail(new Error("ZIP contains too many files (maximum "+MAX_ZIP_FILES+")."));return;}const n=entry.fileName.replace(/\\/g,"/");if(n.startsWith("/")||/^[A-Za-z]:/.test(n)||n.split("/").some(x=>x===".."||x===".")){fail(new Error("ZIP contains an unsafe path."));return;}const mode=(entry.externalFileAttributes>>>16)&0xffff;if((mode&0o170000)===0o120000){fail(new Error("ZIP symbolic links are not allowed."));return;}if(!n.endsWith("/")&&/(?:^|[\x2f])index[.]html$/i.test(n))index=true;total+=entry.uncompressedSize;if(!Number.isSafeInteger(total)||total>MAX_UNZIPPED){fail(new Error("ZIP expanded size exceeds "+MAX_UNZIPPED_MB+" MiB."));return;}zip.readEntry();});zip.readEntry();});});}
async function parseMultipart(req,tempDir){return new Promise((resolve,reject)=>{let bb;try{bb=Busboy({headers:req.headers,limits:{files:3,fields:10,parts:13,fieldSize:64*1024,headerPairs:100}});}catch(e){reject(Object.assign(new Error("Expected multipart/form-data with a valid boundary."),{status:400}));return;}const fields={},files={},tasks=[];let parseError=null;const fail=e=>{if(!parseError)parseError=e;};bb.on("field",(name,value,info)=>{if(info.valueTruncated)fail(Object.assign(new Error("Multipart field is too large."),{status:413}));if(Object.hasOwn(fields,name))fail(Object.assign(new Error("Duplicate multipart field: "+name),{status:400}));else fields[name]=value;});bb.on("file",(field,stream,info)=>{if(!["appFile","logo","firebaseConfig"].includes(field)){fail(Object.assign(new Error("Unexpected file field: "+field),{status:400}));stream.resume();return;}if(files[field]){fail(Object.assign(new Error("Duplicate file field: "+field),{status:400}));stream.resume();return;}const max=field==="logo"?MAX_LOGO:field==="firebaseConfig"?1024*1024:MAX_UPLOAD;const dest=path.join(tempDir,field==="logo"?"logo.upload":field==="firebaseConfig"?"google-services.upload":"app.upload");files[field]={path:dest,originalName:path.basename(info.filename||""),mime:(info.mimeType||"").toLowerCase(),size:0};let count=0;const limiter=new Transform({transform(chunk,enc,cb){count+=chunk.length;if(count>max){cb(Object.assign(new Error(field==="logo"?"Logo exceeds MAX_LOGO_MB ("+MAX_LOGO_MB+" MiB).":field==="firebaseConfig"?"google-services.json exceeds 1 MiB.":"App file exceeds MAX_UPLOAD_MB ("+MAX_UPLOAD_MB+" MiB)."),{status:413}));return;}cb(null,chunk);}});const task=pipeline(stream,limiter,createWriteStream(dest,{flags:"wx"})).then(()=>{files[field].size=count;}).catch(fail);tasks.push(task);});bb.on("filesLimit",()=>fail(Object.assign(new Error("Only appFile, optional logo and optional firebaseConfig uploads are accepted."),{status:400})));bb.on("fieldsLimit",()=>fail(Object.assign(new Error("Too many multipart fields."),{status:400})));bb.on("partsLimit",()=>fail(Object.assign(new Error("Too many multipart parts."),{status:400})));bb.on("error",e=>fail(Object.assign(e,{status:400})));bb.on("close",async()=>{await Promise.all(tasks);if(parseError){reject(parseError);return;}resolve({fields,files});});req.pipe(bb);});}
async function validateAppUpload(file,type){if(!file||file.size<=0)throw Object.assign(new Error("App upload is empty."),{status:400});const ext=path.extname(file.originalName).toLowerCase(),head=await headOf(file.path);if(type==="zip"){if(ext!==".zip"||head.length<4||head[0]!==0x50||head[1]!==0x4b)throw Object.assign(new Error("App file must be a valid ZIP archive."),{status:400});await validateZip(file.path);return "zip";}if(type==="html"){const sample=(await headOf(file.path,64*1024)).toString("utf8");if(![".html",".htm"].includes(ext)||head.includes(0)||!/<[a-z][a-z0-9-]*/i.test(sample))throw Object.assign(new Error("App file must be a valid HTML document (.html or .htm)."),{status:400});return "html";}throw Object.assign(new Error("Multipart uploads require source.type to be html or zip."),{status:400});}
async function uploadToRelease(tag,files){const uploadStarted=performance.now();const rel=await gh("/releases",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({tag_name:tag,name:"Temporary upload "+tag,draft:true,prerelease:true})});try{for(const file of files){const stat=await fs.stat(file.path);const url="https://uploads.github.com/repos/"+REPO+"/releases/"+rel.id+"/assets?name="+encodeURIComponent(file.name);const body=Readable.toWeb(createReadStream(file.path));const r=await fetch(url,{method:"POST",headers:{authorization:"Bearer "+GITHUB_TOKEN,accept:"application/vnd.github+json","content-type":"application/octet-stream","content-length":String(stat.size)},body,duplex:"half",signal:AbortSignal.timeout(30*60*1000)});if(!r.ok)throw new Error("GitHub release asset upload failed ("+r.status+"): "+(await r.text()).slice(0,300));}console.info("[timing] backend-release-upload "+((performance.now()-uploadStarted)/1000).toFixed(3)+"s files="+files.length);return rel;}catch(e){console.error("[timing] backend-release-upload-failed "+((performance.now()-uploadStarted)/1000).toFixed(3)+"s",e.message);try{await gh("/releases/"+rel.id,{method:"DELETE"});}catch{}throw e;}}
async function deleteRelease(tag){try{const r=await gh("/releases/tags/"+encodeURIComponent(tag));await gh("/releases/"+r.id,{method:"DELETE"});}catch{}}
const RUNS_PATH="/actions/workflows/"+encodeURIComponent(WORKFLOW)+"/runs?event=workflow_dispatch&branch="+encodeURIComponent(REF)+"&per_page=100";
async function findRun(id){const d=await gh(RUNS_PATH);return d.workflow_runs?.find(r=>r.display_title==="APK build / "+id)||null;}
async function publicRelease(tag){try{return await gh("/releases/tags/"+encodeURIComponent(tag));}catch{return null;}}
function apkUrl(rel){return rel?.assets?.find(a=>typeof a.name==="string"&&a.name.toLowerCase().endsWith(".apk"))?.browser_download_url||null;}
function pump(){while(activeCount<MAX_CONCURRENT_BUILDS&&queue.length){const job=queue.shift();activeCount++;void runJob(job);}}
// One shared poller for all running builds: a single GitHub call per tick no matter how many builds are active.
// Every 2s while any watched build is younger than 60s, otherwise every 5s (protects the 5000 req/hour limit).
const watching=new Set();let pollTimer=null;
function pollDelay(){const n=Date.now();for(const j of watching)if(n-j.watchStart<60000)return 2000;return 5000;}
function schedulePoll(){if(pollTimer||!watching.size)return;pollTimer=setTimeout(pollAll,pollDelay());}
async function finishJob(job,run){try{job.state=run.conclusion==="success"?"completed":"failed";job.runUrl=run.html_url;console.info("[timing] github-runner-queue "+(run.run_started_at&&run.created_at?((new Date(run.run_started_at)-new Date(run.created_at))/1000).toFixed(3):"unknown")+"s workflow-runtime "+(run.run_started_at&&run.updated_at?((new Date(run.updated_at)-new Date(run.run_started_at))/1000).toFixed(3):"unknown")+"s request="+job.id);job.conclusion=run.conclusion;const rel=job.state==="completed"?await publicRelease("apk-"+job.id):null;job.downloadUrl=apkUrl(rel);await sendBuildPush(job,job.state);}catch(e){console.error("finish job",e);}finally{activeCount--;pump();}}
async function pollAll(){pollTimer=null;if(!watching.size)return;try{const d=await gh(RUNS_PATH);const runs=d.workflow_runs||[];for(const job of [...watching]){const run=runs.find(r=>r.display_title==="APK build / "+job.id);if(run?.status==="completed"){watching.delete(job);await finishJob(job,run);}}}catch(e){console.error("queue poll",e);}schedulePoll();}
async function runJob(job){job.state="dispatching";console.info("[timing] backend-queue-wait "+((Date.now()-Date.parse(job.createdAt))/1000).toFixed(3)+"s request="+job.id);const dispatchStarted=performance.now();try{await gh("/actions/workflows/"+encodeURIComponent(WORKFLOW)+"/dispatches",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({ref:REF,inputs:{config:"build-config.json",config_json_base64:job.config64||"",request_id:job.id,upload_tag:job.uploadTag||""}})});job.state="running";console.info("[timing] github-workflow-dispatch "+((performance.now()-dispatchStarted)/1000).toFixed(3)+"s request="+job.id);}catch(e){job.state="failed";job.error="Could not dispatch build. Check backend logs and GitHub token permissions.";console.error(e);await sendBuildPush(job,"failed");if(job.uploadTag)await deleteRelease(job.uploadTag);activeCount--;pump();return;}
 job.watchStart=Date.now();watching.add(job);schedulePoll();}
async function handleBuild(req,res){if(!rate(req))return send(res,429,{error:"Rate limit exceeded: maximum "+MAX_REQUESTS_PER_MINUTE+" build requests per minute per IP."});if(queue.length>=100)return send(res,429,{error:"Build queue is full. Try again later."});if(!GITHUB_TOKEN)return send(res,503,{error:"Backend GITHUB_TOKEN is not configured."});const ct=req.headers["content-type"]||"";let config,uploadFiles=[],tempDir=null;
 if(ct.toLowerCase().startsWith("multipart/form-data")){tempDir=await fs.mkdtemp(path.join(os.tmpdir(),"apkcreator-upload-"));try{const {fields,files}=await parseMultipart(req,tempDir);try{config=JSON.parse(fields.config||"");}catch{throw Object.assign(new Error("Multipart field 'config' must contain valid JSON."),{status:400});}if(!files.appFile)throw Object.assign(new Error("Upload the app file in multipart field 'appFile'."),{status:400});if(!config||typeof config!=="object"||!config.source||typeof config.source!=="object"||!config.app||typeof config.app!=="object")throw Object.assign(new Error("Multipart config must include source and app objects."),{status:400});const kind=await validateAppUpload(files.appFile,config.source.type);const assets=[{name:"app."+kind,path:files.appFile.path}];config.app=config.app||{};config.app.logo="";if(files.firebaseConfig){if(!config.notifications?.enabled)throw Object.assign(new Error("Enable notifications before uploading google-services.json."),{status:400});let firebase;try{firebase=JSON.parse(await fs.readFile(files.firebaseConfig.path,"utf8"));}catch{throw Object.assign(new Error("google-services.json is not valid JSON."),{status:400});}const projectId=firebase.project_info?.project_id;const androidApps=(firebase.client||[]).map(x=>x.client_info?.android_client_info?.package_name).filter(Boolean);if(!projectId||!androidApps.length)throw Object.assign(new Error("This file is not a valid Firebase Android google-services.json."),{status:400});const registered=androidApps[0];if(config.app.packageName&&config.app.packageName!==registered)throw Object.assign(new Error("Package name mismatch. Use the Firebase Android app package: "+registered),{status:400});config.app.packageName=registered;config.notifications.googleServicesFile=".api-upload/google-services.json";assets.push({name:"google-services.json",path:files.firebaseConfig.path});}else if(config.notifications?.enabled){throw Object.assign(new Error("Upload google-services.json to enable Firebase notifications."),{status:400});}if(files.logo){const logoKind=imageKind(await headOf(files.logo.path));if(!logoKind)throw Object.assign(new Error("Logo must be a valid PNG or JPG image."),{status:400});assets.push({name:"logo."+logoKind,path:files.logo.path});config.app.logo=".api-upload/logo."+logoKind;}config.source.value=".api-upload/app."+kind;uploadFiles=assets;}catch(e){await fs.rm(tempDir,{recursive:true,force:true});throw e;}}
 else{const b=await read(req);try{config=JSON.parse(b.toString("utf8")).config;}catch{return send(res,400,{error:"Expected JSON body: {config: ...}"});}}
 const parsed=schema.safeParse(config);if(!parsed.success){if(tempDir)await fs.rm(tempDir,{recursive:true,force:true});return send(res,400,{error:"Invalid build config.",details:parsed.error.issues.map(i=>({path:i.path.join("."),message:i.message}))});}config=parsed.data;
 if(!uploadFiles.length&&config.source.type!=="url"&&!safeRelative(config.source.value)){if(tempDir)await fs.rm(tempDir,{recursive:true,force:true});return send(res,400,{error:"source.value must be a safe repository-relative path."});}
 if(config.app.logo&&!safeRelative(config.app.logo)){if(tempDir)await fs.rm(tempDir,{recursive:true,force:true});return send(res,400,{error:"app.logo must be a safe repository-relative path."});}
 if(config.splash.image&&!safeRelative(config.splash.image)){if(tempDir)await fs.rm(tempDir,{recursive:true,force:true});return send(res,400,{error:"splash.image must be a safe repository-relative path."});}
 if(config.source.type==="url"){try{const u=new URL(config.source.value);if(!["http:","https:"].includes(u.protocol)||u.username||u.password)throw 0;}catch{if(tempDir)await fs.rm(tempDir,{recursive:true,force:true});return send(res,400,{error:"source.value must be a valid HTTP(S) URL without credentials."});}}
 const json=JSON.stringify(config);if(Buffer.byteLength(json)>30000){if(tempDir)await fs.rm(tempDir,{recursive:true,force:true});return send(res,413,{error:"Build config exceeds 30 KB."});}if(dailyLimitReached(req)){if(tempDir)await fs.rm(tempDir,{recursive:true,force:true});return send(res,429,{error:"Daily build limit reached: maximum "+MAX_BUILDS_PER_IP_PER_DAY+" builds per IP per UTC day."});}
 const id=randomUUID(),uploadTag=uploadFiles.length?"upload-"+id:"";try{if(uploadFiles.length)await uploadToRelease(uploadTag,uploadFiles);}catch(e){if(tempDir)await fs.rm(tempDir,{recursive:true,force:true});throw e;}finally{if(tempDir)await fs.rm(tempDir,{recursive:true,force:true});}
 const tokenHeader=req.headers["x-fcm-token"];const fcmToken=typeof tokenHeader==="string"&&tokenHeader.length<=4096?tokenHeader:"";const job={id,state:"queued",uploadTag,fcmToken,config64:Buffer.from(json).toString("base64"),createdAt:new Date().toISOString()};jobs.set(id,job);queue.push(job);pump();const proto=(req.headers["x-forwarded-proto"]||(req.socket.encrypted?"https":"http")).toString().split(",")[0].trim();const statusUrl=proto+"://"+req.headers.host+"/api/build/"+id;return send(res,202,{requestId:id,status:job.state,queuePosition:job.state==="queued"?queue.indexOf(job)+1:0,activeBuilds:activeCount,maxConcurrentBuilds:MAX_CONCURRENT_BUILDS,statusUrl,message:"Build request accepted and queued."});}
const TEST_PAGE=String.raw`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>APK Creator API Test</title><style>body{font:16px system-ui,sans-serif;max-width:560px;margin:32px auto;padding:0 16px;color:#172033}label{display:block;margin:14px 0 6px}input,select,button{box-sizing:border-box;width:100%;padding:12px;border:1px solid #ccd3df;border-radius:8px;font:inherit}button{margin-top:18px;background:#1d4ed8;color:white;border:0;font-weight:600}#status{white-space:pre-wrap;margin-top:18px}a{display:block;margin-top:12px;overflow-wrap:anywhere}</style></head><body><h1>APK Creator</h1><p>Simple backend test page. Builds are limited per IP.</p><form id="f"><label>Source type</label><select id="type"><option value="html">HTML file</option><option value="zip">ZIP website</option><option value="url">Website URL</option></select><label>HTML / ZIP file or website URL</label><input id="source" required><label>App name</label><input id="appName" maxlength="50" value="My Website" required><label>Optional PNG/JPG logo</label><input id="logo" type="file" accept=".png,.jpg,.jpeg,image/png,image/jpeg"><button id="go">Create APK</button></form><div id="status" role="status"></div><a id="download" hidden>Download APK</a><script>
const $=id=>document.getElementById(id),form=$('f'),type=$('type'),source=$('source'),logo=$('logo'),status=$('status'),download=$('download'),go=$('go');
function sync(){source.type=type.value==='url'?'url':'file';source.accept=type.value==='html'?'.html,.htm,text/html':type.value==='zip'?'.zip,application/zip':'';logo.disabled=type.value==='url';}type.addEventListener('change',sync);sync();
form.addEventListener('submit',async e=>{e.preventDefault();go.disabled=true;download.hidden=true;status.textContent='Submitting build...';try{const k=type.value,cfg={source:{type:k,value:k==='url'?source.value.trim():k==='html'?'upload.html':'upload.zip'},app:{name:$('appName').value.trim(),logo:'',packageName:'',versionName:'1.0.0',versionCode:1,minSdk:23},splash:{mode:'default',image:null},bars:{mode:'color',top:'#000000',bottom:'#000000'},notifications:{enabled:false},permissions:[]};let r;if(k==='url')r=await fetch('/api/build',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({config:cfg})});else{const d=new FormData();d.append('config',JSON.stringify(cfg));if(!source.files[0])throw Error('Choose an app file.');d.append('appFile',source.files[0]);if(logo.files[0])d.append('logo',logo.files[0]);r=await fetch('/api/build',{method:'POST',body:d});}let b=await r.json();if(!r.ok)throw Error(b.error||'Build request failed');status.textContent='Queued: '+b.requestId;for(let i=0;i<1100;i++){await new Promise(ok=>setTimeout(ok,i<30?2000:5000));r=await fetch(b.statusUrl);b=await r.json();status.textContent='Status: '+b.status+(b.queuePosition?' (queue '+b.queuePosition+')':'');if(b.status==='completed'){if(b.downloadUrl){download.href=b.downloadUrl;download.textContent='Download APK';download.hidden=false;}else status.textContent+=' — download link not available yet.';break;}if(b.status==='failed')throw Error(b.error||'Build failed. Check Actions logs.');if(i===1099)status.textContent='Still processing. Request ID: '+b.requestId;}}catch(err){status.textContent=err.message;}finally{go.disabled=false;}});
</script></body></html>`;

async function handleMcp(req,res){
 let message;
 try { message=JSON.parse((await read(req)).toString("utf8")); }
 catch { return send(res,400,{jsonrpc:"2.0",id:null,error:{code:-32700,message:"Invalid JSON-RPC request."}}); }
 const id=message.id??null, method=message.method, params=message.params||{};
 const reply=(result)=>send(res,200,{jsonrpc:"2.0",id,result});
 const fail=(code,messageText)=>send(res,200,{jsonrpc:"2.0",id,error:{code,message:messageText}});
 if(method==="notifications/initialized") { res.writeHead(202); return res.end(); }
 if(method==="ping") return reply({});
 if(method==="initialize") return reply({
  protocolVersion:params.protocolVersion||"2025-03-26",
  capabilities:{tools:{}},
  serverInfo:{name:"the-apk-creator",version:"1.0.0"}
 });
 if(method==="tools/list") return reply({tools:[
  {name:"create_apk_build",description:"Create an APK build from a validated build-config JSON object. URL sources are supported directly; uploaded HTML/ZIP files should use POST /api/build multipart.",inputSchema:{type:"object",properties:{config:{type:"object",description:"Complete build configuration matching build-config.json."},fcmToken:{type:"string",description:"Optional FCM device token for build notifications."}},required:["config"]}},
  {name:"get_build_status",description:"Get the current status, queue position and GitHub Actions run URL for an APK build.",inputSchema:{type:"object",properties:{requestId:{type:"string"}},required:["requestId"]}},
  {name:"get_apk_download",description:"Get the public app.apk download URL after a successful build.",inputSchema:{type:"object",properties:{requestId:{type:"string"}},required:["requestId"]}}
 ]});
 if(method!=="tools/call") return fail(-32601,"Method not found.");
 const name=params.name,args=params.arguments||{};
 try {
  if(name==="create_apk_build"){
   const body=JSON.stringify({config:args.config});
   const fakeReq=Readable.from([Buffer.from(body)]);
   fakeReq.method="POST";fakeReq.url="/api/build";
   fakeReq.headers={...req.headers,"content-type":"application/json","x-fcm-token":typeof args.fcmToken==="string"?args.fcmToken:""};
   fakeReq.socket=req.socket;
   const fakeRes={statusCode:200,body:"",writeHead(code){this.statusCode=code;},end(value){this.body=String(value||"");}};
   await handleBuild(fakeReq,fakeRes);
   const payload=JSON.parse(fakeRes.body||"{}");
   if(fakeRes.statusCode<200||fakeRes.statusCode>=300) throw new Error(payload.error||"Build request rejected.");
   return reply({content:[{type:"text",text:"Build accepted: "+payload.requestId}],structuredContent:payload});
  }
  if(name==="get_build_status"||name==="get_apk_download"){
   const requestId=String(args.requestId||"");
   if(!/^[0-9a-f-]{36}$/i.test(requestId)) throw new Error("A valid build requestId is required.");
   if(!statusRate(req)) throw new Error("Status rate limit exceeded.");
   const job=jobs.get(requestId);
   let status;
   if(job){
    status={requestId,status:job.state,conclusion:job.conclusion||null,runUrl:job.runUrl||null,downloadUrl:job.downloadUrl||null,error:job.error||null,queuePosition:job.state==="queued"?queue.indexOf(job)+1:0};
   } else {
    const run=await findRun(requestId);
    if(!run) throw new Error("Build request not found.");
    const rel=run.status==="completed"&&run.conclusion==="success"?await publicRelease("apk-"+requestId):null;
    status={requestId,status:run.status,conclusion:run.conclusion||null,runUrl:run.html_url,downloadUrl:apkUrl(rel)};
   }
   if(name==="get_apk_download"&&!status.downloadUrl) throw new Error("APK download is not ready yet.");
   const payload=name==="get_apk_download"?{requestId,fileName:"app.apk",mimeType:"application/vnd.android.package-archive",downloadUrl:status.downloadUrl}:status;
   return reply({content:[{type:"text",text:name==="get_apk_download"?"APK download URL: "+payload.downloadUrl:"Build status: "+status.status}],structuredContent:payload});
  }
  return fail(-32602,"Unknown tool name.");
 } catch(e) { return reply({content:[{type:"text",text:e.message||"MCP tool failed."}],isError:true}); }
}

const server=createServer(async(req,res)=>{try{if(!cors(req,res))return send(res,403,{error:"Origin not allowed."});if(req.method==="OPTIONS"){res.writeHead(204);return res.end();}const u=new URL(req.url||"/","http://localhost");if(req.method==="GET"&&u.pathname==="/"){res.writeHead(200,{"content-type":"text/html; charset=utf-8","cache-control":"no-store"});return res.end(TEST_PAGE);}if(req.method==="GET"&&u.pathname==="/health")return send(res,200,{ok:true,service:"apk-creator-api"});if(u.pathname.startsWith("/api/admin/")){if(!auth(req))return send(res,401,{error:"Unauthorized."});return send(res,404,{error:"Admin endpoint not implemented."});}if(req.method==="POST"&&u.pathname==="/api/build")return await handleBuild(req,res);if(req.method==="POST"&&u.pathname==="/api/mcp"){if(!mcpProxyAuth(req))return send(res,401,{error:"MCP requests must use the authenticated Vercel connector."});return await handleMcp(req,res);}const m=req.method==="GET"&&u.pathname.match(/^\/api\/build\/([0-9a-f-]{36})$/i);if(m){if(!statusRate(req))return send(res,429,{error:"Status rate limit exceeded: maximum "+MAX_STATUS_REQUESTS_PER_MINUTE+" requests per minute per IP."});const id=m[1],j=jobs.get(id);if(j)return send(res,200,{requestId:id,status:j.state,conclusion:j.conclusion||null,runUrl:j.runUrl||null,downloadUrl:j.downloadUrl||null,error:j.error||null,queuePosition:j.state==="queued"?queue.indexOf(j)+1:0,activeBuilds:activeCount,maxConcurrentBuilds:MAX_CONCURRENT_BUILDS});const run=await findRun(id);if(!run)return send(res,404,{error:"Build request not found on this backend."});const rel=run.status==="completed"&&run.conclusion==="success"?await publicRelease("apk-"+id):null;return send(res,200,{requestId:id,status:run.status,conclusion:run.conclusion||null,runUrl:run.html_url,downloadUrl:apkUrl(rel)});}return send(res,404,{error:"Not found."});}catch(e){console.error("[api]",e);return send(res,e.status||500,{error:e.status?e.message:"Backend request failed. Check server logs and GitHub token permissions."});}});
server.requestTimeout=60*60*1000;server.headersTimeout=65*60*1000;server.keepAliveTimeout=5000;
async function githubStartupCheck(){
 console.info("[startup] GitHub token source: process.env.GITHUB_TOKEN (value hidden); configured="+Boolean(GITHUB_TOKEN));
 if(!GITHUB_TOKEN){console.error("[startup] GitHub checks skipped: GITHUB_TOKEN is missing.");return;}
 const checks=[
  {name:"repository GET /repos/{owner}/{repo}",path:""},
  {name:"release-list GET /repos/{owner}/{repo}/releases?per_page=1",path:"/releases?per_page=1"}
 ];
 for(const check of checks){
  const started=performance.now();
  try{
   await gh(check.path);
   console.info("[startup] PASS "+check.name+" using env GITHUB_TOKEN ("+((performance.now()-started)/1000).toFixed(3)+"s)");
  }catch(e){
   const status=String(e?.message||"").match(/GitHub API (\d{3})/)?.[1]||"unknown";
   console.error("[startup] FAIL "+check.name+" using env GITHUB_TOKEN; HTTP="+status+"; "+String(e?.message||e).slice(0,240));
  }
 }
}
server.listen(PORT,"0.0.0.0",()=>{
 console.log("APK Creator API listening on "+PORT+" (MAX_UPLOAD_MB="+MAX_UPLOAD_MB+", MAX_LOGO_MB="+MAX_LOGO_MB+", MAX_CONCURRENT_BUILDS="+MAX_CONCURRENT_BUILDS+", MAX_BUILDS_PER_IP_PER_DAY="+MAX_BUILDS_PER_IP_PER_DAY+")");
 void githubStartupCheck();
});
