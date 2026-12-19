const Busboy=require("busboy");
const crypto=require("crypto");
const OWNER="zapchatappsupport-eng",REPO="apk-creator";
const API="https://api.github.com";
const MAX_FILE=3*1024*1024,MAX_LOGO=512*1024;
const rates=global.__apkCreatorRates||(global.__apkCreatorRates=new Map());
function send(res,status,data){res.statusCode=status;res.setHeader("content-type","application/json; charset=utf-8");res.setHeader("cache-control","no-store");res.end(JSON.stringify(data));}
async function gh(path,token,options={}){
 const r=await fetch(API+path,{...options,headers:{"Accept":"application/vnd.github+json","Authorization":"Bearer "+token,"X-GitHub-Api-Version":"2022-11-28","User-Agent":"The-APK-Creator",...(options.headers||{})}});
 const raw=await r.text();let data={};try{data=raw?JSON.parse(raw):{}}catch{}
 if(!r.ok)throw new Error("GitHub API "+r.status+": "+(data.message||"request failed"));
 return data;
}
function parseForm(req){
 return new Promise((resolve,reject)=>{
  const fields={},files={};let failure=null;
  let bb;try{bb=Busboy({headers:req.headers,limits:{files:2,fileSize:MAX_FILE,fields:4,fieldSize:65536}})}catch(e){reject(e);return;}
  bb.on("field",(n,v)=>{fields[n]=v;});
  bb.on("file",(name,stream,info)=>{
   const max=name==="logo"?MAX_LOGO:MAX_FILE;const chunks=[];let size=0;
   stream.on("data",chunk=>{size+=chunk.length;if(size<=max)chunks.push(chunk);else failure=new Error(name==="logo"?"Icon must be 512 KB or smaller.":"HTML/ZIP upload must be 3 MB or smaller.");});
   stream.on("limit",()=>{failure=new Error(name==="logo"?"Icon must be 1 MB or smaller.":"HTML/ZIP upload must be 4 MB or smaller.");});
   stream.on("end",()=>{files[name]={buffer:Buffer.concat(chunks),filename:info.filename,mime:info.mimeType,size};});
  });
  bb.on("filesLimit",()=>failure=new Error("Too many uploaded files."));
  bb.on("fieldsLimit",()=>failure=new Error("Too many form fields."));
  bb.on("error",reject);
  bb.on("close",()=>failure?reject(failure):resolve({fields,files}));
  req.pipe(bb);
 });
}
module.exports=async function(req,res){
 if(req.method!=="POST")return send(res,405,{error:"Method not allowed."});
 const token=process.env.GITHUB_TOKEN;
 if(!token)return send(res,503,{error:"Build engine is not connected yet. Vercel needs the GITHUB_TOKEN environment variable."});
 const ip=(req.headers["x-forwarded-for"]||"unknown").split(",")[0].trim();const now=Date.now();const entry=rates.get(ip)||{count:0,start:now};
 if(now-entry.start>3600000){entry.count=0;entry.start=now;}entry.count++;rates.set(ip,entry);
 if(entry.count>4)return send(res,429,{error:"Build limit reached for this network. Please try again later."});
 let tag="";
 try{
  const {fields,files}=await parseForm(req);
  const c=JSON.parse(fields.config||"{}");
  if(!c.source||!["html","zip","url"].includes(c.source.type))throw new Error("Choose an HTML file, ZIP file or website URL.");
  if(!c.app||typeof c.app.name!=="string"||!c.app.name.trim()||c.app.name.length>50)throw new Error("Enter a valid app name.");
  if(!c.app.packageName||!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,5}$/.test(c.app.packageName))throw new Error("Invalid app package name.");
  if(c.source.type==="url"){
   const u=new URL(c.source.value);if(u.protocol!=="https:"||u.username||u.password)throw new Error("Enter a public HTTPS website URL.");
  }else{
   if(!files.appFile)throw new Error("Select your HTML or ZIP file.");
   const ext=(files.appFile.filename||"").toLowerCase();
   if(c.source.type==="html"&&!/\.(html|htm)$/.test(ext))throw new Error("Select an HTML file.");
   if(c.source.type==="zip"&&!/\.zip$/.test(ext))throw new Error("Select a ZIP file.");
   c.source.value=c.source.type==="html"?"source.html":"source.zip";
  }
  if(files.logo){if(!/\.(png|jpe?g)$/.test((files.logo.filename||"").toLowerCase()))throw new Error("App icon must be PNG or JPG.");c.app.logo="logo.png";}else c.app.logo="";
  const id=crypto.randomUUID();tag="src-"+id;
  const release=await gh("/repos/"+OWNER+"/"+REPO+"/releases",token,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({tag_name:tag,name:"Temporary APK source "+id,draft:true,prerelease:true,target_commitish:"main"})});
  const uploadBase=release.upload_url.replace(/\{.*$/,"");
  const assets=[{name:"config.json",buffer:Buffer.from(JSON.stringify(c)),type:"application/json"}];
  if(files.appFile)assets.push({name:c.source.value,buffer:files.appFile.buffer,type:c.source.type==="zip"?"application/zip":"text/html"});
  if(files.logo)assets.push({name:"logo.png",buffer:files.logo.buffer,type:files.logo.mime||"image/png"});
  for(const a of assets){
   const u=uploadBase+"?name="+encodeURIComponent(a.name);
   await ghUpload(u,token,a.buffer,a.type);
  }
  await gh("/repos/"+OWNER+"/"+REPO+"/actions/workflows/build.yml/dispatches",token,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({ref:"main",inputs:{request_id:id,upload_tag:tag}})});
  return send(res,202,{requestId:id,status:"queued",statusUrl:"/api/build/"+id});
 }catch(e){
  if(tag){try{const r=await gh("/repos/"+OWNER+"/"+REPO+"/releases/tags/"+tag,token);await gh("/repos/"+OWNER+"/"+REPO+"/releases/"+r.id,token,{method:"DELETE"});await gh("/repos/"+OWNER+"/"+REPO+"/git/refs/tags/"+tag,token,{method:"DELETE"});}catch{}}
  console.error("[apk-build-request]",String(e.message||e).slice(0,300));
  return send(res,400,{error:e.message||"Could not start the APK build."});
 }
};
async function ghUpload(url,token,buffer,type){
 const r=await fetch(url,{method:"POST",headers:{"Authorization":"Bearer "+token,"Accept":"application/vnd.github+json","Content-Type":type,"Content-Length":String(buffer.length),"User-Agent":"The-APK-Creator"},body:buffer});
 if(!r.ok){const t=await r.text();throw new Error("GitHub asset upload failed ("+r.status+"): "+t.slice(0,180));}
}