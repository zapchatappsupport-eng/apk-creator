package com.apkcreator.template

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.webkit.*
import android.widget.FrameLayout
import android.widget.Toast
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : Activity() {
 private lateinit var web: WebView
 private var chooser: ValueCallback<Array<Uri>>? = null
 private var permissionCallback: ((Boolean)->Unit)? = null
 private var permissionRequestCode=5001
 private val selected by lazy { BuildConfig.PERMISSIONS.split(",").filter{it.isNotBlank()}.toSet() }

 override fun onCreate(savedInstanceState:Bundle?){super.onCreate(savedInstanceState);applyBars()
  web=WebView(this);setContentView(FrameLayout(this).apply{addView(web)})
  web.settings.javaScriptEnabled=true;web.settings.domStorageEnabled=true;web.settings.allowFileAccess=true;web.settings.allowContentAccess=true
  web.addJavascriptInterface(ApkCreatorBridge(this),"ApkCreator")
  web.webViewClient=object:WebViewClient(){
   override fun onPageFinished(v:WebView?,url:String?){super.onPageFinished(v,url)}
   override fun onReceivedError(v:WebView,r:WebResourceRequest,e:WebResourceError){if(r.isForMainFrame)offline()}
   override fun shouldOverrideUrlLoading(v:WebView,r:WebResourceRequest):Boolean{
    val u=r.url;if(u.scheme in listOf("http","https","file","about"))return false
    return try{startActivity(Intent(Intent.ACTION_VIEW,u));true}catch(_:Exception){true}
   }
  }
  web.webChromeClient=object:WebChromeClient(){
   override fun onShowFileChooser(v:WebView?,cb:ValueCallback<Array<Uri>>,p:FileChooserParams):Boolean{
    chooser?.onReceiveValue(null);chooser=cb
    return try{startActivityForResult(p.createIntent(),4100);true}catch(_:Exception){chooser=null;false}
   }
   override fun onGeolocationPermissionsShowPrompt(origin:String,cb:GeolocationPermissions.Callback){
    if(!selected.contains("location")){cb.invoke(origin,false,false);return}
    ask(Manifest.permission.ACCESS_FINE_LOCATION){cb.invoke(origin,it,false)}
   }
   override fun onPermissionRequest(req:PermissionRequest){
    val perms=req.resources.mapNotNull{when(it){PermissionRequest.RESOURCE_VIDEO_CAPTURE->Manifest.permission.CAMERA;PermissionRequest.RESOURCE_AUDIO_CAPTURE->Manifest.permission.RECORD_AUDIO;else->null}}
    if(perms.isEmpty()||perms.any{!isSelected(it)}){req.deny();return}
    askMany(perms.distinct()){ok->runOnUiThread{if(ok)req.grant(req.resources)else req.deny()}}
   }
  }
  web.setDownloadListener{url,_,_,_,_->try{startActivity(Intent(Intent.ACTION_VIEW,Uri.parse(url)))}catch(_:Exception){Toast.makeText(this,"Unable to open download",Toast.LENGTH_SHORT).show()}}
  val source=assets.open("source-url.txt").bufferedReader().use{it.readText().trim()}
  if(source.isNotEmpty())web.loadUrl(source)else web.loadUrl("file:///android_asset/site/index.html")
  askSelectedAtLaunch()
 }
 private fun applyBars(){when(BuildConfig.BAR_MODE){
  "fullscreen"->{window.statusBarColor=Color.TRANSPARENT;window.navigationBarColor=Color.TRANSPARENT;window.decorView.systemUiVisibility=5894 or 1024 or 512}
  "fullscreen-nav"->{window.statusBarColor=Color.TRANSPARENT;window.decorView.systemUiVisibility=4 or 1024}
  else->{window.statusBarColor=color(BuildConfig.STATUS_COLOR);window.navigationBarColor=color(BuildConfig.NAV_COLOR)}
 }}
 private fun color(s:String)=try{Color.parseColor(s)}catch(_:Exception){Color.BLACK}
 private fun offline(){web.loadData("<meta name='viewport' content='width=device-width'><body style='font:16px system-ui;text-align:center;padding:20vh 8vw'><h2>You're offline</h2><p>Check your connection and retry.</p><button onclick='location.reload()'>Retry</button></body>","text/html","UTF-8")}
 private fun isSelected(p:String)=when(p){Manifest.permission.CAMERA->selected.contains("camera");Manifest.permission.RECORD_AUDIO->selected.contains("microphone");Manifest.permission.ACCESS_FINE_LOCATION->selected.contains("location");else->false}
 private fun askSelectedAtLaunch(){val p=mutableListOf<String>();if(selected.contains("camera"))p.add(Manifest.permission.CAMERA);if(selected.contains("microphone"))p.add(Manifest.permission.RECORD_AUDIO);if(selected.contains("location"))p.add(Manifest.permission.ACCESS_FINE_LOCATION);askMany(p){}}
 private fun ask(p:String,done:(Boolean)->Unit){askMany(listOf(p),done)}
 private fun askMany(list:List<String>,done:(Boolean)->Unit){val missing=list.filter{ContextCompat.checkSelfPermission(this,it)!=PackageManager.PERMISSION_GRANTED};if(missing.isEmpty()){done(true);return};permissionCallback=done;permissionRequestCode++;ActivityCompat.requestPermissions(this,missing.toTypedArray(),permissionRequestCode)}
 override fun onRequestPermissionsResult(code:Int,p:Array<out String>,r:IntArray){super.onRequestPermissionsResult(code,p,r);if(code==permissionRequestCode){val cb=permissionCallback;permissionCallback=null;cb?.invoke(r.isNotEmpty()&&r.all{it==PackageManager.PERMISSION_GRANTED})}}
 @Deprecated("WebView file chooser compatibility")
 override fun onActivityResult(code:Int,result:Int,data:Intent?){super.onActivityResult(code,result,data);if(code==4100){chooser?.onReceiveValue(if(result==RESULT_OK)WebChromeClient.FileChooserParams.parseResult(result,data)else null);chooser=null}}
 @Deprecated("Back navigation")
 override fun onBackPressed(){if(::web.isInitialized&&web.canGoBack())web.goBack()else super.onBackPressed()}
 fun bridgePermission(name:String):Boolean{val p=when(name.lowercase()){"camera"->Manifest.permission.CAMERA;"microphone"->Manifest.permission.RECORD_AUDIO;"location"->Manifest.permission.ACCESS_FINE_LOCATION;else->return false};if(!isSelected(p))return false;runOnUiThread{ask(p){}};return true}
}
class ApkCreatorBridge(private val activity:MainActivity){
 @JavascriptInterface fun requestPermission(name:String)=activity.bridgePermission(name)
 @JavascriptInterface fun notify(title:String,body:String)="unsupported: FCM is not configured in Phase 1"
 @JavascriptInterface fun getFcmToken():String?=null
}
