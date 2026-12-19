#!/usr/bin/env python3
import argparse, html, json, os, re, shutil, stat, zipfile
from pathlib import Path, PurePosixPath
from PIL import Image, ImageDraw, ImageFont

LIMIT_UPLOAD=4*1024*1024
LIMIT_EXPANDED=120*1024*1024
LIMIT_FILES=5000
PERMISSIONS={
 "camera":["android.permission.CAMERA"],
 "microphone":["android.permission.RECORD_AUDIO"],
 "location":["android.permission.ACCESS_FINE_LOCATION","android.permission.ACCESS_COARSE_LOCATION"],
 "notifications":["android.permission.POST_NOTIFICATIONS"],
 "storage":["android.permission.READ_MEDIA_IMAGES","android.permission.READ_MEDIA_VIDEO"]
}
SIZES={"mdpi":48,"hdpi":72,"xhdpi":96,"xxhdpi":144,"xxxhdpi":192}

def safe_path(root, name):
    p=PurePosixPath(name.replace("\\","/"))
    if p.is_absolute() or any(x in ("..",".") for x in p.parts) or (p.parts and ":" in p.parts[0]):
        raise ValueError("Unsafe ZIP path rejected.")
    target=(root.joinpath(*p.parts)).resolve()
    if root.resolve() not in target.parents and target.resolve()!=root.resolve():
        raise ValueError("ZIP path escapes its destination.")
    return target

def extract_zip(source, dest):
    dest.mkdir(parents=True,exist_ok=True)
    total=0;count=0
    with zipfile.ZipFile(source) as z:
        for info in z.infolist():
            count+=1
            if count>LIMIT_FILES: raise ValueError("ZIP contains too many files.")
            mode=(info.external_attr>>16)&0xffff
            if stat.S_ISLNK(mode): raise ValueError("ZIP symbolic links are not allowed.")
            target=safe_path(dest,info.filename)
            if info.is_dir(): target.mkdir(parents=True,exist_ok=True);continue
            total+=info.file_size
            if total>LIMIT_EXPANDED: raise ValueError("ZIP expanded size exceeds 120 MB.")
            target.parent.mkdir(parents=True,exist_ok=True)
            with z.open(info) as src, target.open("xb") as out: shutil.copyfileobj(src,out)
    if (dest/"index.html").is_file(): return
    children=list(dest.iterdir())
    dirs=[x for x in children if x.is_dir()]
    if len(dirs)!=1 or any(x.is_file() for x in children) or not (dirs[0]/"index.html").is_file():
        raise ValueError("ZIP must contain index.html at its root or in one top-level folder.")
    inner=dirs[0]
    for item in list(inner.iterdir()): shutil.move(str(item),str(dest/item.name))
    inner.rmdir()

def make_icon(app_name, logo, res):
    base=Image.new("RGBA",(512,512),(37,99,235,255))
    if logo:
        image=Image.open(logo).convert("RGBA")
        image.thumbnail((340,340),Image.Resampling.LANCZOS)
        base.alpha_composite(image,((512-image.width)//2,(512-image.height)//2))
    else:
        words=[x for x in app_name.strip().split() if x]
        initials=("".join(x[0] for x in words[:2]) if len(words)>1 else words[0][:2]).upper()
        draw=ImageDraw.Draw(base)
        font_path="/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
        try: font=ImageFont.truetype(font_path,190)
        except: font=ImageFont.load_default()
        box=draw.textbbox((0,0),initials,font=font)
        draw.text(((512-(box[2]-box[0]))/2,(512-(box[3]-box[1]))/2-box[1]),initials,font=font,fill="white")
    for density,size in SIZES.items():
        folder=res/("mipmap-"+density);folder.mkdir(parents=True,exist_ok=True)
        out=base.resize((size,size),Image.Resampling.LANCZOS)
        out.save(folder/"ic_launcher.png")
        out.save(folder/"ic_launcher_round.png")

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--config",required=True);ap.add_argument("--template",default="android-template");ap.add_argument("--out",default=".build/android")
    a=ap.parse_args()
    cfg_path=Path(a.config).resolve();base=cfg_path.parent
    c=json.loads(cfg_path.read_text(encoding="utf-8"))
    source=c.get("source",{});app=c.get("app",{});splash=c.get("splash",{});bars=c.get("bars",{})
    kind=source.get("type");value=source.get("value","")
    if kind not in ("html","zip","url"): raise ValueError("Source type must be HTML, ZIP or website URL.")
    name=str(app.get("name","")).strip()
    if not name or len(name)>50: raise ValueError("App name must contain 1 to 50 characters.")
    package=app.get("packageName","")
    if not re.fullmatch(r"[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,5}",package): raise ValueError("Invalid Android package name.")
    if kind=="url":
        from urllib.parse import urlparse
        u=urlparse(value)
        if u.scheme!="https" or not u.hostname or u.username or u.password: raise ValueError("Website URL must be a public HTTPS URL.")
    else:
        src=(base/value).resolve()
        if base not in src.parents or not src.is_file() or src.stat().st_size>LIMIT_UPLOAD: raise ValueError("Uploaded website file is missing or too large.")
        if kind=="html" and src.suffix.lower() not in (".html",".htm"): raise ValueError("HTML source must be an .html or .htm file.")
        if kind=="zip" and src.suffix.lower()!=".zip": raise ValueError("ZIP source must be a .zip file.")
    logo_name=app.get("logo","")
    logo=(base/logo_name).resolve() if logo_name else None
    if logo and (base not in logo.parents or not logo.is_file() or logo.stat().st_size>1024*1024): raise ValueError("App icon is missing or too large.")
    out=Path(a.out).resolve()
    if out.exists(): shutil.rmtree(out)
    shutil.copytree(Path(a.template),out)
    assets=out/"app/src/main/assets";assets.mkdir(parents=True,exist_ok=True)
    (assets/"source-url.txt").write_text(value if kind=="url" else "",encoding="utf-8")
    site=assets/"site";site.mkdir(parents=True,exist_ok=True)
    if kind=="html": shutil.copy2(src,site/"index.html")
    elif kind=="zip": extract_zip(src,site)
    res=out/"app/src/main/res"
    make_icon(name,logo,res)
    manifest=out/"app/src/main/AndroidManifest.xml"
    xml=manifest.read_text(encoding="utf-8")
    requested=[]
    for p in c.get("permissions",[]):
        requested.extend(PERMISSIONS.get(p,[]))
    declarations="\n".join(' <uses-permission android:name="'+p+'" />' for p in sorted(set(requested)))
    xml=xml.replace("<!-- GENERATED_PERMISSIONS -->",declarations)
    manifest.write_text(xml,encoding="utf-8")
    (res/"values/strings.xml").write_text("<resources><string name=\"app_name\">"+html.escape(name)+"</string></resources>",encoding="utf-8")
    (res/"values/colors.xml").write_text("<resources><color name=\"icon_background\">#2563EB</color></resources>",encoding="utf-8")
    splash_mode=splash.get("mode","default")
    if splash_mode not in ("off","default"): raise ValueError("Splash mode must be default or off.")
    top=bars.get("top","#000000");bottom=bars.get("bottom","#000000")
    if not re.fullmatch(r"#[0-9a-fA-F]{6}",top) or not re.fullmatch(r"#[0-9a-fA-F]{6}",bottom): raise ValueError("Top and bottom bar colors must be valid hex colors.")
    props=out/"gradle.properties"
    with props.open("a",encoding="utf-8") as f:
        f.write("\nAPK_APP_NAME="+name.replace("\n"," ")+"\n")
        f.write("APK_APP_ID="+package+"\n")
        f.write("APK_VERSION_NAME="+str(app.get("versionName","1.0.0"))+"\n")
        f.write("APK_VERSION_CODE="+str(int(app.get("versionCode",1)))+"\n")
        f.write("APK_SPLASH_MODE="+splash_mode+"\nAPK_BAR_MODE=color\nAPK_STATUS_COLOR="+top+"\nAPK_NAV_COLOR="+bottom+"\nAPK_PERMISSIONS="+",".join(c.get("permissions",[]))+"\n")
    print("[engine] Source prepared:",kind)
    print("[engine] Android template copied and configured.")
    print("[engine] App icon generated; package:",package)
    print("[engine] Preparation complete.")

if __name__=="__main__":
    main()
