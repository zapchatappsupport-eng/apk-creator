package com.apkcreator.template

import android.Manifest
import android.app.Activity
import android.app.DownloadManager
import android.os.Environment
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.BitmapFactory
import android.view.*
import android.net.Uri
import android.os.Bundle
import android.webkit.*
import android.webkit.URLUtil
import android.widget.*
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessaging

class MainActivity : Activity() {
 private lateinit var web: WebView
 private lateinit var root: FrameLayout
 private var splash: View? = null
 private var chooser: ValueCallback<Array<Uri>>? = null
 private var startHost: String? = null
 private var permissionCallback: ((Boolean)->Unit)? = null
 private var permissionRequestCode=5001
 private val selected by lazy { BuildConfig.PERMISSIONS.split(",").filter{it.isNotBlank()}.toSet() }

 override fun onCreate(savedInstanceState:Bundle?){super.onCreate(savedInstanceState);applyBars()
  root=FrameLayout(this);web=WebView(this);root.addView(web);setContentView(root);showSplash()
  web.settings.javaScriptEnabled=true;web.settings.domStorageEnabled=true;web.settings.allowFileAccess=true;web.settings.allowContentAccess=true
  web.addJavascriptInterface(ApkCreatorBridge(this),"ApkCreator")
  web.webViewClient=object:WebViewClient(){
   override fun onPageFinished(v:WebView?,url:String?){super.onPageFinished(v,url);hideSplash();if(BuildConfig.BAR_MODE=="match-app")applyPageTheme()}
   override fun onReceivedError(v:WebView,r:WebResourceRequest,e:WebResourceError){if(r.isForMainFrame)offline()}
   override fun shouldOverrideUrlLoading(v:WebView,r:WebResourceRequest):Boolean{
    val u=r.url
    if(u.scheme=="file"||u.scheme=="about")return false
    if(u.scheme=="http"||u.scheme=="https"){
     if(startHost!=null&&u.host==startHost)return false
     return try{startActivity(Intent(Intent.ACTION_VIEW,u));true}catch(_:Exception){true}
    }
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
  web.setDownloadListener{url,userAgent,contentDisposition,mimeType,_->
   try{val request=DownloadManager.Request(Uri.parse(url)).setMimeType(mimeType).addRequestHeader("User-Agent",userAgent).setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED).setDestinationInExternalFilesDir(this,Environment.DIRECTORY_DOWNLOADS,URLUtil.guessFileName(url,contentDisposition,mimeType));(getSystemService(DOWNLOAD_SERVICE) as DownloadManager).enqueue(request);Toast.makeText(this,"Download started",Toast.LENGTH_SHORT).show()}catch(_:Exception){Toast.makeText(this,"Unable to download this file",Toast.LENGTH_SHORT).show()}
  }
  val source=assets.open("source-url.txt").bufferedReader().use{it.readText().trim()}
  if(source.isNotEmpty()){startHost=Uri.parse(source).host;web.loadUrl(source)}else web.loadUrl("file:///android_asset/site/index.html")
  if(selected.contains("notifications")) { AppNotificationChannels.create(this); FirebaseMessaging.getInstance().subscribeToTopic("apk_"+packageName.replace(".","_")) }
  askSelectedAtLaunch()
 }
 private fun showSplash(){if(BuildConfig.SPLASH_MODE=="off")return
  val panel=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;gravity=Gravity.CENTER;setPadding(32,32,32,32);setBackgroundColor(Color.WHITE)}
  val image=ImageView(this);image.adjustViewBounds=true
  try{if(BuildConfig.SPLASH_MODE=="custom"){image.setImageBitmap(BitmapFactory.decodeStream(assets.open("custom-splash")))}else image.setImageResource(R.mipmap.ic_launcher)}catch(_:Exception){}
  panel.addView(image,LinearLayout.LayoutParams(144,144))
  if(BuildConfig.SPLASH_MODE=="default"){val progress=ProgressBar(this);panel.addView(progress,LinearLayout.LayoutParams(40,40).apply{topMargin=22});panel.addView(TextView(this).apply{text="Loading...";textSize=15f;setTextColor(Color.DKGRAY);gravity=Gravity.CENTER},LinearLayout.LayoutParams(-2,-2).apply{topMargin=10})}
  splash=panel;root.addView(panel,FrameLayout.LayoutParams(-1,-1))
 }
 private fun hideSplash(){runOnUiThread{splash?.let{root.removeView(it)};splash=null}}
 private fun applyPageTheme(){web.evaluateJavascript("(function(){var m=document.querySelector('meta[name=theme-color]');return m?m.content:''})()"){v->try{val value=v.trim('"');if(value.matches(Regex("#[0-9a-fA-F]{6}"))){window.statusBarColor=Color.parseColor(value);window.navigationBarColor=Color.parseColor(value)}}catch(_:Exception){}}}
 private fun applyBars(){when(BuildConfig.BAR_MODE){
  "fullscreen"->{window.statusBarColor=Color.TRANSPARENT;window.navigationBarColor=Color.TRANSPARENT;window.decorView.systemUiVisibility=5894 or 1024 or 512}
  "fullscreen-nav"->{window.statusBarColor=Color.TRANSPARENT;window.decorView.systemUiVisibility=4 or 1024}
  else->{window.statusBarColor=color(BuildConfig.STATUS_COLOR);window.navigationBarColor=color(BuildConfig.NAV_COLOR)}
 }}
 private fun color(s:String)=try{Color.parseColor(s)}catch(_:Exception){Color.BLACK}
 private fun offline(){web.loadData("<meta name='viewport' content='width=device-width'><body style='font:16px system-ui;text-align:center;padding:20vh 8vw'><h2>You're offline</h2><p>Check your connection and retry.</p><button onclick='location.reload()'>Retry</button></body>","text/html","UTF-8")}
 private fun isSelected(p:String)=when(p){Manifest.permission.CAMERA->selected.contains("camera");Manifest.permission.RECORD_AUDIO->selected.contains("microphone");Manifest.permission.ACCESS_FINE_LOCATION->selected.contains("location");Manifest.permission.POST_NOTIFICATIONS->selected.contains("notifications");else->false}
 private fun askSelectedAtLaunch(){val p=mutableListOf<String>();if(selected.contains("camera"))p.add(Manifest.permission.CAMERA);if(selected.contains("microphone"))p.add(Manifest.permission.RECORD_AUDIO);if(selected.contains("location"))p.add(Manifest.permission.ACCESS_FINE_LOCATION);if(selected.contains("notifications")&&android.os.Build.VERSION.SDK_INT>=33)p.add(Manifest.permission.POST_NOTIFICATIONS);askMany(p){}}
 private fun ask(p:String,done:(Boolean)->Unit){askMany(listOf(p),done)}
 private fun askMany(list:List<String>,done:(Boolean)->Unit){val applicable=list.filter{it!=Manifest.permission.POST_NOTIFICATIONS||android.os.Build.VERSION.SDK_INT>=33};val missing=applicable.filter{ContextCompat.checkSelfPermission(this,it)!=PackageManager.PERMISSION_GRANTED};if(missing.isEmpty()){done(true);return};permissionCallback=done;permissionRequestCode++;ActivityCompat.requestPermissions(this,missing.toTypedArray(),permissionRequestCode)}
 override fun onRequestPermissionsResult(code:Int,p:Array<out String>,r:IntArray){super.onRequestPermissionsResult(code,p,r);if(code==permissionRequestCode){val cb=permissionCallback;permissionCallback=null;cb?.invoke(r.isNotEmpty()&&r.all{it==PackageManager.PERMISSION_GRANTED})}}
 @Deprecated("WebView file chooser compatibility")
 override fun onActivityResult(code:Int,result:Int,data:Intent?){super.onActivityResult(code,result,data);if(code==4100){chooser?.onReceiveValue(if(result==RESULT_OK)WebChromeClient.FileChooserParams.parseResult(result,data)else null);chooser=null}}
 @Deprecated("Back navigation")
 override fun onBackPressed(){if(::web.isInitialized&&web.canGoBack())web.goBack()else super.onBackPressed()}
 fun bridgePermission(name:String):Boolean{val p=when(name.lowercase()){"camera"->Manifest.permission.CAMERA;"microphone"->Manifest.permission.RECORD_AUDIO;"location"->Manifest.permission.ACCESS_FINE_LOCATION;"notifications"->if(android.os.Build.VERSION.SDK_INT>=33)Manifest.permission.POST_NOTIFICATIONS else return true;else->return false};if(!isSelected(p))return false;runOnUiThread{ask(p){}};return true}
}
class ApkCreatorBridge(private val activity:MainActivity){
 @JavascriptInterface fun requestPermission(name:String)=activity.bridgePermission(name)
 @JavascriptInterface fun notify(title:String,body:String)="Push messages are delivered by Firebase Cloud Messaging." 
 @JavascriptInterface fun getFcmToken():String?=null
}
