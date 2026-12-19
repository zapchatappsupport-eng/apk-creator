const OWNER="zapchatappsupport-eng",REPO="apk-creator";
function send(res,status,data){res.statusCode=status;res.setHeader("content-type","application/json; charset=utf-8");res.setHeader("cache-control","no-store");res.end(JSON.stringify(data));}
async function gh(path,token){
 const r=await fetch("https://api.github.com"+path,{headers:{"Accept":"application/vnd.github+json","Authorization":"Bearer "+token,"X-GitHub-Api-Version":"2022-11-28","User-Agent":"The-APK-Creator"}});
 const raw=await r.text();let data={};try{data=raw?JSON.parse(raw):{}}catch{}
 if(!r.ok){const e=new Error(data.message||"GitHub request failed");e.status=r.status;throw e;}return data;
}
module.exports=async function(req,res){
 if(req.method!=="GET")return send(res,405,{error:"Method not allowed."});
 const id=String(req.query.id||"");if(!/^[0-9a-f-]{36}$/i.test(id))return send(res,400,{error:"Invalid build ID."});
 const token=process.env.GITHUB_TOKEN;if(!token)return send(res,503,{error:"Build engine is not connected yet."});
 try{
  let release=null;
  try{release=await gh("/repos/"+OWNER+"/"+REPO+"/releases/tags/apk-"+id,token);}catch(e){if(e.status!==404)throw e;}
  if(release){
   const asset=(release.assets||[]).find(x=>x.name==="app.apk");
   if(asset)return send(res,200,{requestId:id,status:"completed",downloadUrl:asset.browser_download_url});
  }
  const runs=await gh("/repos/"+OWNER+"/"+REPO+"/actions/runs?event=workflow_dispatch&branch=main&per_page=100",token);
  const run=(runs.workflow_runs||[]).find(x=>String(x.display_title||x.name||"").includes(id));
  if(run){
   if(run.status==="completed"&&run.conclusion!=="success")return send(res,200,{requestId:id,status:"failed",error:"GitHub Actions build failed. Open the workflow run to inspect its logs.",runUrl:run.html_url});
   return send(res,200,{requestId:id,status:run.status==="queued"?"queued":"building",runUrl:run.html_url});
  }
  return send(res,200,{requestId:id,status:"queued"});
 }catch(e){console.error("[apk-build-status]",String(e.message||e).slice(0,200));return send(res,e.status||502,{error:"Could not read GitHub build status."});}
};