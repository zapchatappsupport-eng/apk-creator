import fs from "node:fs/promises";import path from "node:path";import AdmZip from "adm-zip";import sharp from "sharp";import type {BuildConfig} from "./config.js";import {packageFor} from "./config.js";
const MAX_HTML=5*1024*1024,MAX_ZIP=50*1024*1024,MAX_EXPANDED=200*1024*1024;
const iconSizes:Record<string,number>={mdpi:48,hdpi:72,xhdpi:96,xxhdpi:144,xxxhdpi:192};
async function icons(c:BuildConfig,root:string){
 let input:Buffer;
 if(c.app.logo){const s=await fs.stat(c.app.logo);if(!s.isFile()||s.size>10*1024*1024)throw Error("Logo exceeds 10 MiB.");if(![".png",".jpg",".jpeg",".webp"].includes(path.extname(c.app.logo).toLowerCase()))throw Error("Logo must be PNG, JPEG, or WebP.");input=await fs.readFile(c.app.logo);}
 else input=Buffer.from('<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg"><rect width="512" height="512" rx="110" fill="#2563eb"/><path d="M140 140h232v58H198v58h145v58H198v58h174v58H140z" fill="white"/></svg>');
 const res=path.join(root,"app/src/main/res");
 for(const [d,n] of Object.entries(iconSizes)){const dir=path.join(res,"mipmap-"+d);await fs.mkdir(dir,{recursive:true});const b=await sharp(input).resize(n,n,{fit:"contain",background:{r:255,g:255,b:255,alpha:0}}).png().toBuffer();await fs.writeFile(path.join(dir,"ic_launcher.png"),b);await fs.writeFile(path.join(dir,"ic_launcher_round.png"),b);}
 const ad=path.join(res,"mipmap-anydpi-v26");await fs.mkdir(ad,{recursive:true});
 const xml='<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@color/icon_background"/><foreground android:drawable="@mipmap/ic_launcher_foreground"/></adaptive-icon>';
 await fs.writeFile(path.join(ad,"ic_launcher.xml"),xml);await fs.writeFile(path.join(ad,"ic_launcher_round.xml"),xml);
 await fs.writeFile(path.join(res,"mipmap-xxxhdpi/ic_launcher_foreground.png"),await sharp(input).resize(108,108,{fit:"contain"}).png().toBuffer());
}
async function stageSource(c:BuildConfig,assets:string){
 await fs.mkdir(assets,{recursive:true});await fs.writeFile(path.join(assets,"source-url.txt"),c.source.type==="url"?c.source.value:"");
 const site=path.join(assets,"site");await fs.mkdir(site,{recursive:true});if(c.source.type==="url")return;
 if(c.source.type==="html"){const s=await fs.stat(c.source.value);if(!s.isFile()||s.size>MAX_HTML||![".html",".htm"].includes(path.extname(c.source.value).toLowerCase()))throw Error("HTML must be .html/.htm and no larger than 5 MiB.");await fs.copyFile(c.source.value,path.join(site,"index.html"));return;}
 const s=await fs.stat(c.source.value);if(!s.isFile()||s.size>MAX_ZIP||path.extname(c.source.value).toLowerCase()!==".zip")throw Error("ZIP must be .zip and no larger than 50 MiB.");
 const zip=new AdmZip(c.source.value);let total=0;for(const e of zip.getEntries()){const n=e.entryName.replace(/\\/g,"/");if(n.startsWith("/")||/^[A-Za-z]:/.test(n)||n.split("/").includes(".."))throw Error("ZIP-slip path rejected: "+e.entryName);total+=e.header.size;if(total>MAX_EXPANDED)throw Error("ZIP expanded size exceeds 200 MiB.");}
 zip.extractAllTo(site,true);
 try{await fs.access(path.join(site,"index.html"));}catch{const entries=await fs.readdir(site,{withFileTypes:true});const dirs=entries.filter(x=>x.isDirectory());if(dirs.length!==1)throw Error("ZIP must contain index.html at root or in one top-level directory.");const nested=path.join(site,dirs[0].name);await fs.access(path.join(nested,"index.html"));const temp=path.join(assets,"site-move");await fs.rename(nested,temp);await fs.rm(site,{recursive:true,force:true});await fs.rename(temp,site);}
}
export async function prepare(c:BuildConfig,work:string){
 const root=path.resolve("android-template"),project=path.join(work,"android");await fs.cp(root,project,{recursive:true});
 const assets=path.join(project,"app/src/main/assets");await stageSource(c,assets);await icons(c,project);
 const perms:Record<string,string[]>={camera:["android.permission.CAMERA"],microphone:["android.permission.RECORD_AUDIO"],location:["android.permission.ACCESS_FINE_LOCATION","android.permission.ACCESS_COARSE_LOCATION"],storage:["android.permission.READ_MEDIA_IMAGES","android.permission.READ_MEDIA_VIDEO"],notifications:["android.permission.POST_NOTIFICATIONS"]};
 const decl=[...new Set(c.permissions.flatMap(p=>perms[p]||[]))].map(p=>`    <uses-permission android:name="${p}" />`).join("\n");
 const mf=path.join(project,"app/src/main/AndroidManifest.xml");let xml=await fs.readFile(mf,"utf8");xml=xml.replace("<!-- GENERATED_PERMISSIONS -->",decl);await fs.writeFile(mf,xml);
 const id=c.app.packageName||packageFor(c.app.name);const safeName=c.app.name.replace(/[&<>"]/g,"");\n const strings=path.join(project,"app/src/main/res/values/strings.xml");await fs.writeFile(strings,`<resources><string name="app_name">${safeName.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")}</string></resources>`);
 await fs.appendFile(path.join(project,"gradle.properties"),[
 `APK_APP_NAME=${safeName.replace(/[^\w .-]/g,"")}`,`APK_APP_ID=${id}`,`APK_VERSION_NAME=${c.app.versionName}`,`APK_VERSION_CODE=${c.app.versionCode}`,`APK_SPLASH_MODE=${c.splash.mode}`,`APK_BAR_MODE=${c.bars.mode}`,`APK_STATUS_COLOR=${c.bars.top}`,`APK_NAV_COLOR=${c.bars.bottom}`,`APK_PERMISSIONS=${c.permissions.join(",")}`].join("\n")+"\n");
 if(c.splash.mode==="custom"){if(!c.splash.image)throw Error("splash.image is required for custom mode.");const b=await fs.readFile(c.splash.image);if(b.length>10*1024*1024)throw Error("Splash image exceeds 10 MiB.");await fs.copyFile(c.splash.image,path.join(assets,"custom-splash"));}
 return project;
}
