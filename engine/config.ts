import {readFile} from "node:fs/promises";import path from "node:path";import {z} from "zod";
const schema=z.object({
 source:z.object({type:z.enum(["zip","html","url"]),value:z.string().min(1).max(4096)}).strict(),
 app:z.object({name:z.string().min(1).max(50),logo:z.string().max(4096).default(""),packageName:z.string().max(255).default(""),versionName:z.string().regex(/^[0-9A-Za-z][0-9A-Za-z._+-]{0,31}$/).default("1.0.0"),versionCode:z.number().int().min(1).max(2100000000).default(1),minSdk:z.literal(23).default(23)}).strict(),
 splash:z.object({mode:z.enum(["off","default","custom"]).default("default"),image:z.string().max(4096).nullable().default(null)}).strict(),
 bars:z.object({mode:z.enum(["color","fullscreen","fullscreen-nav","match-app"]).default("color"),top:z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#000000"),bottom:z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#000000")}).strict(),
 notifications:z.object({enabled:z.boolean().default(false),googleServicesFile:z.string().max(4096).default("")}).strict(),
 permissions:z.array(z.enum(["notifications","camera","microphone","location","storage"])).max(5).default([])
}).strict();
export type BuildConfig=z.infer<typeof schema>;
export async function loadConfig(file:string):Promise<BuildConfig>{
 const base=path.dirname(path.resolve(file));const c=schema.parse(JSON.parse(await readFile(file,"utf8")) as unknown);
 c.source.value=c.source.type==="url"?c.source.value:path.resolve(base,c.source.value);
 if(c.app.logo)c.app.logo=path.resolve(base,c.app.logo);if(c.notifications.googleServicesFile){if(path.isAbsolute(c.notifications.googleServicesFile)||c.notifications.googleServicesFile.split(/[\\/]/).includes(".."))throw Error("Firebase config path must stay inside the build workspace.");c.notifications.googleServicesFile=path.resolve(base,c.notifications.googleServicesFile);if(!c.notifications.googleServicesFile.startsWith(base+path.sep))throw Error("Firebase config path must stay inside the build workspace.");}if(c.splash.image)c.splash.image=path.resolve(base,c.splash.image);
 c.app.name=c.app.name.trim();if(!c.app.name)throw Error("App name cannot be blank.");
 if(c.app.packageName&&!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,5}$/.test(c.app.packageName))throw Error("Invalid package name.");
 if(c.source.type==="url"){const u=new URL(c.source.value);if(!["http:","https:"].includes(u.protocol)||u.username||u.password)throw Error("Source URL must be HTTP(S), without credentials.");}
 return c;
}
export function packageFor(name:string){const slug=name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"").slice(0,24)||"app";return `com.apkcreator.${slug}${Math.random().toString(36).slice(2,8)}`;}
