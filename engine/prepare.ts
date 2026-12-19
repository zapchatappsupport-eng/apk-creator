import fs from "node:fs/promises";
import path from "node:path";
import {performance} from "node:perf_hooks";
import {createWriteStream} from "node:fs";
import {Transform} from "node:stream";
import {pipeline} from "node:stream/promises";
import yauzl from "yauzl";
import sharp from "sharp";
import type {BuildConfig} from "./config.js";
import {packageFor} from "./config.js";

const MiB=1024*1024;
const MAX_UPLOAD=Number(process.env.MAX_UPLOAD_MB||50)*MiB;
const MAX_LOGO=Number(process.env.MAX_LOGO_MB||5)*MiB;
const MAX_EXPANDED=Number(process.env.MAX_UNZIPPED_MB||2048)*MiB;
const MAX_FILES=Number(process.env.MAX_ZIP_FILES||20000);
const iconSizes:Record<string,number>={mdpi:48,hdpi:72,xhdpi:96,xxhdpi:144,xxxhdpi:192};

async function icons(c:BuildConfig,root:string){
 let input:Buffer|string;
 if(c.app.logo){const s=await fs.stat(c.app.logo);if(!s.isFile()||s.size>MAX_LOGO)throw Error("Logo exceeds "+Math.round(MAX_LOGO/MiB)+" MiB.");if(![".png",".jpg",".jpeg"].includes(path.extname(c.app.logo).toLowerCase()))throw Error("Logo must be PNG or JPEG.");input=c.app.logo;}
 else {const words=c.app.name.trim().split(/\\s+/).filter(Boolean);const initials=(words.length>1?words[0][0]+words[1][0]:words[0].slice(0,2)).toUpperCase().replace(/[^A-Z0-9]/g,"A").slice(0,2)||"A";input=Buffer.from('<svg width="512" height="512" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#8b9cff"/><stop offset="1" stop-color="#5546c8"/></linearGradient></defs><rect width="512" height="512" rx="116" fill="url(#g)"/><text x="256" y="286" text-anchor="middle" dominant-baseline="middle" font-family="Arial,sans-serif" font-size="190" font-weight="700" fill="#fff">${initials}</text></svg>');}
 const res=path.join(root,"app/src/main/res");
 for(const [d,n] of Object.entries(iconSizes)){const dir=path.join(res,"mipmap-"+d);await fs.mkdir(dir,{recursive:true});const b=await sharp(input).resize(n,n,{fit:"contain",background:{r:255,g:255,b:255,alpha:0}}).png().toBuffer();await fs.writeFile(path.join(dir,"ic_launcher.png"),b);await fs.writeFile(path.join(dir,"ic_launcher_round.png"),b);}
 const ad=path.join(res,"mipmap-anydpi-v26");await fs.mkdir(ad,{recursive:true});
 const xml='<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@color/icon_background"/><foreground android:drawable="@mipmap/ic_launcher_foreground"/></adaptive-icon>';
 await fs.writeFile(path.join(ad,"ic_launcher.xml"),xml);await fs.writeFile(path.join(ad,"ic_launcher_round.xml"),xml);
 await fs.writeFile(path.join(res,"mipmap-xxxhdpi/ic_launcher_foreground.png"),await sharp(input).resize(108,108,{fit:"contain"}).png().toBuffer());
}

function safeZipName(name:string){const n=name.replace(/\\/g,"/");return !n.startsWith("/")&&!/^[A-Za-z]:/.test(n)&&!n.split("/").some(x=>x===".."||x===".");}
async function extractZip(zipPath:string,dest:string){
 await fs.mkdir(dest,{recursive:true});
 let count=0,total=0,index=false;
 await new Promise<void>((resolve,reject)=>{
  yauzl.open(zipPath,{lazyEntries:true,decodeStrings:true,validateEntrySizes:true},(openErr,zip)=>{
   if(openErr||!zip){reject(openErr||new Error("Unable to open ZIP."));return;}
   let finished=false;
   const fail=(e:Error)=>{if(finished)return;finished=true;zip.close();reject(e);};
   zip.on("error",fail);
   zip.on("end",()=>{if(finished)return;finished=true;resolve();});
   zip.on("entry",entry=>{
    if(finished)return;
    count++;
    if(count>MAX_FILES){fail(new Error("ZIP contains too many files (maximum "+MAX_FILES+")."));return;}
    const name=entry.fileName.replace(/\\/g,"/");
    if(!safeZipName(name)){fail(new Error("ZIP-slip path rejected: "+entry.fileName));return;}
    const mode=(entry.externalFileAttributes>>>16)&0xffff;
    if((mode&0o170000)===0o120000){fail(new Error("ZIP symbolic links are not allowed."));return;}
    const isDir=name.endsWith("/");
    const target=path.resolve(dest,name);
    if(target!==dest&&!target.startsWith(dest+path.sep)){fail(new Error("ZIP-slip path rejected: "+entry.fileName));return;}
    if(!isDir&&/(?:^|[\x2f])index[.]html$/i.test(name))index=true;
    if(entry.uncompressedSize>MAX_EXPANDED||total+entry.uncompressedSize>MAX_EXPANDED){fail(new Error("ZIP expanded size exceeds "+Math.round(MAX_EXPANDED/MiB)+" MiB."));return;}
    if(isDir){fs.mkdir(target,{recursive:true}).then(()=>zip.readEntry()).catch(fail);return;}
    zip.openReadStream(entry,(streamErr,stream)=>{
     if(streamErr||!stream){fail(streamErr||new Error("Unable to read ZIP entry."));return;}
     let actual=0;
     const counter=new Transform({transform(chunk:Buffer,_enc,cb){actual+=chunk.length;if(actual>MAX_EXPANDED||total+actual>MAX_EXPANDED){cb(new Error("ZIP expanded size limit exceeded."));return;}cb(null,chunk);}});
     fs.mkdir(path.dirname(target),{recursive:true}).then(()=>pipeline(stream,counter,createWriteStream(target,{flags:"wx"}))).then(()=>{total+=actual;zip.readEntry();}).catch(fail);
    });
   });
   zip.readEntry();
  });
 });
 if(!index)throw Error("ZIP must contain index.html at its root or inside one top-level folder.");
 const rootIndex=path.join(dest,"index.html");
 try{await fs.access(rootIndex);return;}catch{}
 const entries=await fs.readdir(dest,{withFileTypes:true});
 const dirs=entries.filter(x=>x.isDirectory());
 if(dirs.length!==1||entries.some(x=>!x.isDirectory()))throw Error("ZIP must contain index.html at root or in one top-level directory.");
 const nested=path.join(dest,dirs[0].name);
 try{await fs.access(path.join(nested,"index.html"));}catch{throw Error("ZIP must contain index.html at root or in one top-level directory.");}
 const temp=dest+"-move";await fs.rename(nested,temp);await fs.rm(dest,{recursive:true,force:true});await fs.rename(temp,dest);
}

async function stageSource(c:BuildConfig,assets:string){
 await fs.mkdir(assets,{recursive:true});await fs.writeFile(path.join(assets,"source-url.txt"),c.source.type==="url"?c.source.value:"");
 const site=path.join(assets,"site");await fs.mkdir(site,{recursive:true});if(c.source.type==="url")return;
 if(c.source.type==="html"){const s=await fs.stat(c.source.value);if(!s.isFile()||s.size>MAX_UPLOAD||![".html",".htm"].includes(path.extname(c.source.value).toLowerCase()))throw Error("HTML must be .html/.htm and no larger than "+Math.round(MAX_UPLOAD/MiB)+" MiB.");await fs.copyFile(c.source.value,path.join(site,"index.html"));return;}
 const s=await fs.stat(c.source.value);if(!s.isFile()||s.size>MAX_UPLOAD||path.extname(c.source.value).toLowerCase()!==".zip")throw Error("ZIP must be .zip and no larger than "+Math.round(MAX_UPLOAD/MiB)+" MiB.");
 await extractZip(c.source.value,site);
}
export async function prepare(c:BuildConfig,work:string){
 const root=path.resolve("android-template"),project=path.join(work,"android");
 let t=performance.now();await fs.cp(root,project,{recursive:true});console.log("[timing] template-copy "+((performance.now()-t)/1000).toFixed(3)+"s");
 const assets=path.join(project,"app/src/main/assets");t=performance.now();await stageSource(c,assets);console.log("[timing] source-stage-and-unzip "+((performance.now()-t)/1000).toFixed(3)+"s");t=performance.now();await icons(c,project);console.log("[timing] icon-generation "+((performance.now()-t)/1000).toFixed(3)+"s");t=performance.now();
 const id=c.app.packageName||packageFor(c.app.name);
 if(c.notifications.enabled){if(!c.notifications.googleServicesFile)throw Error("Upload google-services.json to enable Firebase notifications.");const firebasePath=c.notifications.googleServicesFile;const firebase=JSON.parse(await fs.readFile(firebasePath,"utf8"));const client=firebase.client?.find((x:any)=>x.client_info?.android_client_info?.package_name===id);if(!firebase.project_info?.project_id||!client)throw Error("google-services.json must contain an Android app registered with the exact APK package name.");await fs.copyFile(firebasePath,path.join(project,"app/google-services.json"));}
 const perms:Record<string,string[]>={camera:["android.permission.CAMERA"],microphone:["android.permission.RECORD_AUDIO"],location:["android.permission.ACCESS_FINE_LOCATION","android.permission.ACCESS_COARSE_LOCATION"],storage:["android.permission.READ_MEDIA_IMAGES","android.permission.READ_MEDIA_VIDEO"],notifications:["android.permission.POST_NOTIFICATIONS"]};
 const decl=[...new Set(c.permissions.flatMap(p=>perms[p]||[]))].map(p=>`    <uses-permission android:name="${p}" />`).join("\n");
 const mf=path.join(project,"app/src/main/AndroidManifest.xml");let xml=await fs.readFile(mf,"utf8");xml=xml.replace("<!-- GENERATED_PERMISSIONS -->",decl);await fs.writeFile(mf,xml);
 const safeName=c.app.name.replace(/[&<>"]/g,"");
 const strings=path.join(project,"app/src/main/res/values/strings.xml");await fs.writeFile(strings,`<resources><string name="app_name">${safeName.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")}</string></resources>`);
 await fs.appendFile(path.join(project,"gradle.properties"),[
 `APK_APP_NAME=${safeName.replace(/[^\\w .-]/g,"")}`,`APK_APP_ID=${id}`,`APK_VERSION_NAME=${c.app.versionName}`,`APK_VERSION_CODE=${c.app.versionCode}`,`APK_SPLASH_MODE=${c.splash.mode}`,`APK_BAR_MODE=${c.bars.mode}`,`APK_STATUS_COLOR=${c.bars.top}`,`APK_NAV_COLOR=${c.bars.bottom}`,`APK_PERMISSIONS=${c.permissions.join(",")}`].join("\n")+"\n");
 if(c.splash.mode==="custom"){if(!c.splash.image)throw Error("splash.image is required for custom mode.");const b=await fs.readFile(c.splash.image);if(b.length>10*MiB)throw Error("Splash image exceeds 10 MiB.");await fs.copyFile(c.splash.image,path.join(assets,"custom-splash"));}
 console.log("[timing] manifest-firebase-and-build-config "+((performance.now()-t)/1000).toFixed(3)+"s");
 return project;
}
