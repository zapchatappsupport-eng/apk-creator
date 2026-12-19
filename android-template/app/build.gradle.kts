plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }
if (file("google-services.json").exists()) apply(plugin = "com.google.gms.google-services")
fun p(k:String,d:String)=providers.gradleProperty(k).orElse(d).get()
fun q(s:String)="\""+s.replace("\\","\\\\").replace("\"","\\\"")+"\""
android {
 namespace="com.apkcreator.template"
 compileSdk=35
 defaultConfig {
  applicationId=p("APK_APP_ID","com.apkcreator.generated");minSdk=23;targetSdk=35
  versionCode=p("APK_VERSION_CODE","1").toInt();versionName=p("APK_VERSION_NAME","1.0.0")
  buildConfigField("String","APP_NAME",q(p("APK_APP_NAME","My Website")))
  buildConfigField("String","SPLASH_MODE",q(p("APK_SPLASH_MODE","default")))
  buildConfigField("String","BAR_MODE",q(p("APK_BAR_MODE","color")))
  buildConfigField("String","STATUS_COLOR",q(p("APK_STATUS_COLOR","#000000")))
  buildConfigField("String","NAV_COLOR",q(p("APK_NAV_COLOR","#000000")))
  buildConfigField("String","PERMISSIONS",q(p("APK_PERMISSIONS","")))
 }
 buildFeatures { buildConfig=true }
 compileOptions { sourceCompatibility=JavaVersion.VERSION_17;targetCompatibility=JavaVersion.VERSION_17 }
 kotlinOptions { jvmTarget="17" }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-messaging")
    implementation("androidx.core:core:1.15.0")
}
