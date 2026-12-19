package com.theapkcreator.app

import android.app.Activity
import android.app.DownloadManager
import android.os.Environment
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.messaging.FirebaseMessaging
import com.google.android.gms.tasks.Tasks
import androidx.appcompat.app.AppCompatActivity
import com.google.firebase.auth.FirebaseAuth
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.security.SecureRandom
import android.util.Base64
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.app.AlertDialog
import java.util.concurrent.Executors

class DashboardActivity : AppCompatActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val prefs by lazy { getSharedPreferences("creator_dashboard", MODE_PRIVATE) }
    private var sourceType = "url"
    private var appFileUri: Uri? = null
    private var logoUri: Uri? = null
    private lateinit var appName: EditText
    private lateinit var packageName: EditText
    private lateinit var versionName: EditText
    private lateinit var versionCode: EditText
    private lateinit var websiteUrl: EditText
    private lateinit var fileLabel: TextView
    private lateinit var logoLabel: TextView
    private lateinit var statusText: TextView
    private lateinit var urlSourceBox: LinearLayout
    private lateinit var fileSourceBox: LinearLayout
    private lateinit var permissionCamera: CheckBox
    private lateinit var permissionMic: CheckBox
    private lateinit var permissionLocation: CheckBox
    private lateinit var permissionStorage: CheckBox
    private lateinit var permissionNotifications: CheckBox
    private lateinit var splashDefault: RadioButton
    private lateinit var splashOff: RadioButton
    private lateinit var root: LinearLayout

    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) registerPushToken()
    }

    private val appPicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            appFileUri = uri
            try { contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) } catch (_: Exception) {}
            fileLabel.text = "Selected: " + displayName(uri)
        }
    }
    private val logoPicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            logoUri = uri
            try { contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) } catch (_: Exception) {}
            logoLabel.text = "Logo: " + displayName(uri)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (FirebaseAuth.getInstance().currentUser == null) {
            finish()
            return
        }
        renderDashboard()
        enablePushNotifications()
        loadCloudHistory()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
    private fun text(value: String, size: Float = 14f, color: Int = Color.WHITE): TextView =
        TextView(this).apply { this.text = value; textSize = size; setTextColor(color) }
    private fun field(hint: String, value: String = ""): EditText = EditText(this).apply {
        setSingleLine(true)
        this.hint = hint
        setText(value)
        textSize = 14f
        setTextColor(Color.WHITE)
        setHintTextColor(Color.rgb(145, 155, 175))
        setPadding(dp(14), dp(10), dp(14), dp(10))
        setBackgroundColor(Color.rgb(35, 46, 65))
    }
    private fun button(label: String, primary: Boolean = false, action: () -> Unit): Button =
        Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 14f
            setTextColor(Color.WHITE)
            setBackgroundColor(if (primary) Color.rgb(37, 99, 235) else Color.rgb(48, 61, 82))
            setOnClickListener { action() }
        }
    private fun addGap(parent: LinearLayout, height: Int = 10) {
        parent.addView(View(this), LinearLayout.LayoutParams(1, dp(height)))
    }
    private fun section(parent: LinearLayout, title: String, subtitle: String? = null): LinearLayout {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(15), dp(16), dp(15))
            setBackgroundColor(Color.rgb(25, 36, 54))
        }
        card.addView(text(title, 17f))
        if (!subtitle.isNullOrBlank()) {
            addGap(card, 4)
            card.addView(text(subtitle, 12f, Color.rgb(166, 179, 201)))
        }
        addGap(card, 12)
        parent.addView(card, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(12) })
        return card
    }
    private fun addField(parent: LinearLayout, label: String, hint: String, value: String = ""): EditText {
        parent.addView(text(label, 12f, Color.rgb(183, 196, 216)))
        addGap(parent, 4)
        val edit = field(hint, value)
        parent.addView(edit, LinearLayout.LayoutParams(-1, dp(48)))
        addGap(parent, 10)
        return edit
    }

    private fun renderDashboard() {
        window.statusBarColor = Color.rgb(13, 21, 35)
        window.navigationBarColor = Color.rgb(13, 21, 35)
        val scroll = ScrollView(this).apply { setBackgroundColor(Color.rgb(13, 21, 35)) }
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(18), dp(16), dp(28))
        }
        scroll.addView(root)
        setContentView(scroll)

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val heading = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        heading.addView(text("THE APK CREATOR", 12f, Color.rgb(105, 155, 255)))
        heading.addView(text("Build your Android app", 23f))
        header.addView(heading, LinearLayout.LayoutParams(0, -2, 1f))
        header.addView(button("☰") { showProfileMenu() }, LinearLayout.LayoutParams(dp(58), dp(48)))
        root.addView(header)
        addGap(root, 8)
        root.addView(text("Create an APK from your website, HTML file or ZIP.", 13f, Color.rgb(169, 181, 201)))
        addGap(root, 18)

        val source = section(root, "1. Website source", "Choose how your website will be loaded into the APK.")
        val choices = RadioGroup(this).apply { orientation = RadioGroup.HORIZONTAL }
        val urlRadio = RadioButton(this).apply { text = "Website URL"; setTextColor(Color.WHITE); isChecked = true; id = View.generateViewId() }
        val htmlRadio = RadioButton(this).apply { text = "HTML"; setTextColor(Color.WHITE); id = View.generateViewId() }
        val zipRadio = RadioButton(this).apply { text = "ZIP"; setTextColor(Color.WHITE); id = View.generateViewId() }
        choices.addView(urlRadio); choices.addView(htmlRadio); choices.addView(zipRadio)
        source.addView(choices)
        urlSourceBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        websiteUrl = addField(urlSourceBox, "Website URL", "https://example.com")
        source.addView(urlSourceBox)
        fileSourceBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; visibility = View.GONE }
        fileLabel = text("No file selected", 12f, Color.rgb(169, 181, 201))
        fileSourceBox.addView(fileLabel)
        addGap(fileSourceBox, 8)
        fileSourceBox.addView(button("Choose HTML / ZIP file") { appPicker.launch(arrayOf("*/*")) })
        source.addView(fileSourceBox)
        choices.setOnCheckedChangeListener { _, checked ->
            sourceType = when (checked) {
                htmlRadio.id -> "html"
                zipRadio.id -> "zip"
                else -> "url"
            }
            urlSourceBox.visibility = if (sourceType == "url") View.VISIBLE else View.GONE
            fileSourceBox.visibility = if (sourceType == "url") View.GONE else View.VISIBLE
            appFileUri = null
            fileLabel.text = "No file selected"
        }

        val app = section(root, "2. App details", "These details appear in the generated Android app.")
        appName = addField(app, "App name", "My App", "My App")
        packageName = addField(app, "Package name (optional)", "com.example.myapp")
        versionName = addField(app, "Version name", "1.0.0", "1.0.0")
        versionCode = addField(app, "Version code", "1", "1")
        app.addView(button("Choose app logo (PNG/JPG)") { logoPicker.launch(arrayOf("image/png", "image/jpeg")) })
        addGap(app, 5)
        logoLabel = text("No logo selected (optional)", 12f, Color.rgb(169, 181, 201))
        app.addView(logoLabel)

        val customize = section(root, "3. Appearance", "Basic app launch and system bar settings.")
        val splashGroup = RadioGroup(this).apply { orientation = RadioGroup.HORIZONTAL }
        splashDefault = RadioButton(this).apply { text = "Default splash"; setTextColor(Color.WHITE); isChecked = true }
        splashOff = RadioButton(this).apply { text = "No splash"; setTextColor(Color.WHITE) }
        splashGroup.addView(splashDefault); splashGroup.addView(splashOff)
        customize.addView(splashGroup)
        customize.addView(text("Status bar and navigation bar use a clean dark theme in this version.", 12f, Color.rgb(169, 181, 201)))

        val perms = section(root, "4. App permissions", "Only selected permissions are added to the generated app.")
        permissionCamera = check(perms, "Camera")
        permissionMic = check(perms, "Microphone")
        permissionLocation = check(perms, "Location")
        permissionStorage = check(perms, "Storage")
        permissionNotifications = check(perms, "Notifications (generated app support is limited)")

        val build = section(root, "5. Build APK", "Your build server is connected automatically.")
        statusText = text("Ready to create your APK.", 13f, Color.rgb(177, 193, 216))
        build.addView(statusText)
        addGap(build, 12)
        build.addView(button("Create APK", true) { submitBuild() }, LinearLayout.LayoutParams(-1, dp(52)))

        val history = section(root, "Recent builds", "Builds saved to your account and this device.")
        renderHistory(history)
        root.addView(text("The APK Creator • Free to use", 11f, Color.rgb(123, 138, 160)).apply { gravity = Gravity.CENTER })
    }

    private fun showProfileMenu() {
        val user = FirebaseAuth.getInstance().currentUser
        val profile = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(8), dp(18), dp(4))
        }
        profile.addView(text(user?.displayName ?: "Your account", 18f))
        addGap(profile, 3)
        profile.addView(text(user?.email ?: "Google account", 13f, Color.rgb(169, 181, 201)))
        addGap(profile, 18)
        profile.addView(text("MCP CONNECTION", 11f, Color.rgb(105, 155, 255)))
        addGap(profile, 5)
        profile.addView(text("https://theapkcreator.vercel.app/mcp", 13f, Color.WHITE))
        addGap(profile, 10)
        profile.addView(text("Generate an API key to connect your own AI client. The key is shown only once. Regenerating it disables the previous key.", 12f, Color.rgb(169, 181, 201)))
        addGap(profile, 10)
        profile.addView(button("Generate / Regenerate API Key", true) { generateMcpKey() },
            LinearLayout.LayoutParams(-1, dp(48)))
        addGap(profile, 8)
        profile.addView(button("Sign out") {
            FirebaseAuth.getInstance().signOut()
            startActivity(Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
            })
            finish()
        }, LinearLayout.LayoutParams(-1, dp(46)))
        AlertDialog.Builder(this)
            .setTitle("Profile")
            .setView(profile)
            .setPositiveButton("Close", null)
            .show()
    }

    private fun enablePushNotifications() {
        if (android.os.Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            notificationPermission.launch(android.Manifest.permission.POST_NOTIFICATIONS)
        } else {
            registerPushToken()
        }
    }

    private fun registerPushToken() {
        val uid = FirebaseAuth.getInstance().currentUser?.uid ?: return
        FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
            prefs.edit().putString("fcm_token", token).apply()
            FirebaseFirestore.getInstance().collection("users").document(uid)
                .collection("devices").document(token)
                .set(mapOf("token" to token, "platform" to "android", "updatedAt" to FieldValue.serverTimestamp()))
        }
    }

    private fun check(parent: LinearLayout, label: String): CheckBox {
        val c = CheckBox(this).apply { text = label; setTextColor(Color.WHITE); textSize = 13f }
        parent.addView(c)
        return c
    }

    private fun displayName(uri: Uri): String {
        var name = uri.lastPathSegment ?: "selected file"
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) name = c.getString(0) ?: name
        }
        return name
    }

    private fun generateMcpKey() {
        val user = FirebaseAuth.getInstance().currentUser ?: return
        AlertDialog.Builder(this)
            .setTitle("Generate a new MCP API key?")
            .setMessage("Your previous MCP key will stop working immediately.")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Generate") { _, _ ->
                worker.execute {
                    try {
                        val idToken = Tasks.await(user.getIdToken(true)).token
                            ?: throw IllegalStateException("Could not verify your Google account. Please sign in again.")
                        val bytes = ByteArray(32)
                        SecureRandom().nextBytes(bytes)
                        val key = "apk_live_" + Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
                        val connection = (URL("https://theapkcreator.vercel.app/api/mcp-key").openConnection() as HttpURLConnection).apply {
                            requestMethod = "POST"
                            connectTimeout = 20000
                            readTimeout = 30000
                            doOutput = true
                            setRequestProperty("Content-Type", "application/json; charset=utf-8")
                            setRequestProperty("Authorization", "Bearer $idToken")
                        }
                        connection.outputStream.use { it.write(JSONObject().put("apiKey", key).toString().toByteArray(Charsets.UTF_8)) }
                        val code = connection.responseCode
                        val stream = if (code in 200..299) connection.inputStream else connection.errorStream
                        val response = BufferedReader(InputStreamReader(stream)).use { it.readText() }
                        connection.disconnect()
                        val payload = JSONObject(response)
                        if (code !in 200..299) throw IllegalStateException(payload.optString("error").ifBlank { "Server returned HTTP $code." })
                        runOnUiThread {
                            val input = EditText(this).apply {
                                setText(key)
                                isSingleLine = true
                                setTextIsSelectable(true)
                            }
                            AlertDialog.Builder(this)
                                .setTitle("Copy your MCP API key")
                                .setMessage("Save this key somewhere safe. It will not be shown again.")
                                .setView(input)
                                .setPositiveButton("Copy key") { _, _ ->
                                    val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                                    clipboard.setPrimaryClip(ClipData.newPlainText("The APK Creator MCP API key", key))
                                    Toast.makeText(this, "API key copied.", Toast.LENGTH_SHORT).show()
                                }
                                .setNegativeButton("Close", null)
                                .show()
                        }
                    } catch (error: Exception) {
                        runOnUiThread {
                            Toast.makeText(this, "Could not save API key: " + (error.localizedMessage ?: "Please try again."), Toast.LENGTH_LONG).show()
                        }
                    }
                }
            }.show()
    }

    private fun submitBuild() {
        val name = appName.text.toString().trim()
        if (name.isBlank()) { statusText.text = "Enter an app name."; return }
        if (sourceType == "url" && websiteUrl.text.toString().trim().isBlank()) {
            statusText.text = "Enter your website URL."; return
        }
        if (sourceType != "url" && appFileUri == null) {
            statusText.text = "Choose your HTML or ZIP file."; return
        }
        val url = websiteUrl.text.toString().trim()
        if (sourceType == "url" && !(url.startsWith("https://") || url.startsWith("http://"))) {
            statusText.text = "Website URL must start with http:// or https://."; return
        }
        val version = versionCode.text.toString().toIntOrNull() ?: 1
        val permissions = JSONArray()
        if (permissionCamera.isChecked) permissions.put("camera")
        if (permissionMic.isChecked) permissions.put("microphone")
        if (permissionLocation.isChecked) permissions.put("location")
        if (permissionStorage.isChecked) permissions.put("storage")
        if (permissionNotifications.isChecked) permissions.put("notifications")
        val config = JSONObject().apply {
            put("source", JSONObject().put("type", sourceType).put("value", when (sourceType) {
                "url" -> url
                "html" -> "upload.html"
                else -> "upload.zip"
            }))
            put("app", JSONObject().put("name", name).put("logo", "").put("packageName", packageName.text.toString().trim())
                .put("versionName", versionName.text.toString().trim().ifBlank { "1.0.0" })
                .put("versionCode", version.coerceAtLeast(1)).put("minSdk", 23))
            put("splash", JSONObject().put("mode", if (splashOff.isChecked) "off" else "default").put("image", JSONObject.NULL))
            put("bars", JSONObject().put("mode", "color").put("top", "#101827").put("bottom", "#101827"))
            put("notifications", JSONObject().put("enabled", permissionNotifications.isChecked))
            put("permissions", permissions)
        }
        statusText.text = "Submitting build request..."
        worker.execute {
            try {
                val base = getJson("https://theapkcreator.vercel.app/api/config").getString("backendUrl").trimEnd('/')
                val accepted = if (sourceType == "url") postJson(base + "/api/build", JSONObject().put("config", config))
                    else postMultipart(base + "/api/build", config)
                val requestId = accepted.getString("requestId")
                val statusUrl = accepted.optString("statusUrl").ifBlank { "$base/api/build/$requestId" }
                saveHistory(name, requestId, "queued", "", config.toString())
                runOnUiThread { statusText.text = "Build queued • $requestId"; refreshHistory() }
                var finished = false
                repeat(540) {
                    if (finished) return@repeat
                    Thread.sleep(10000)
                    val state = getJson(statusUrl)
                    val status = state.optString("status", "unknown")
                    val queue = state.optInt("queuePosition", 0)
                    runOnUiThread { statusText.text = if (queue > 0) "Build queued • position $queue" else "Build status: $status" }
                    if (status == "completed") {
                        val download = state.optString("downloadUrl")
                        saveHistory(name, requestId, "completed", download, config.toString())
                        runOnUiThread {
                            statusText.text = if (download.isNotBlank()) "Build completed! Your APK is ready." else "Build completed, but the download link is not available yet."
                            if (download.isNotBlank()) {
                                val downloadButton = button("Download APK", true) {
                                    downloadApk(download, name)
                                }
                                (statusText.parent as? LinearLayout)?.addView(downloadButton)
                            }
                            refreshHistory()
                        }
                        finished = true
                    } else if (status == "failed") {
                        val message = state.optString("error").ifBlank { "Build failed. Open the GitHub Actions run to inspect the error." }
                        saveHistory(name, requestId, "failed", "", config.toString())
                        runOnUiThread { statusText.text = message; refreshHistory() }
                        finished = true
                    }
                }
                if (!finished) runOnUiThread { statusText.text = "Still processing. Request ID: $requestId" }
            } catch (e: Exception) {
                runOnUiThread { statusText.text = "Build request error: " + (e.message ?: "Please check your backend URL.") }
            }
        }
    }

    private fun postJson(endpoint: String, body: JSONObject): JSONObject {
        val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"; connectTimeout = 20000; readTimeout = 60000; doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
            prefs.getString("fcm_token", "")?.takeIf { it.isNotBlank() }?.let { setRequestProperty("X-FCM-Token", it) }
        }
        conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
        return readResponse(conn)
    }

    private fun postMultipart(endpoint: String, config: JSONObject): JSONObject {
        val boundary = "CreatorBoundary" + System.currentTimeMillis()
        val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"; connectTimeout = 30000; readTimeout = 60 * 60 * 1000
            doOutput = true; setChunkedStreamingMode(64 * 1024)
            setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
            prefs.getString("fcm_token", "")?.takeIf { it.isNotBlank() }?.let { setRequestProperty("X-FCM-Token", it) }
        }
        conn.outputStream.use { out ->
            fun partHeader(value: String) { out.write(value.toByteArray(Charsets.UTF_8)) }
            partHeader("--$boundary\r\nContent-Disposition: form-data; name=\"config\"\r\nContent-Type: application/json; charset=utf-8\r\n\r\n")
            partHeader(config.toString() + "\r\n")
            writeFilePart(out, boundary, "appFile", appFileUri ?: throw IllegalStateException("Choose an app file."), displayName(appFileUri!!))
            if (logoUri != null) writeFilePart(out, boundary, "logo", logoUri!!, displayName(logoUri!!))
            partHeader("--$boundary--\r\n")
        }
        return readResponse(conn)
    }

    private fun writeFilePart(out: java.io.OutputStream, boundary: String, field: String, uri: Uri, filename: String) {
        val safeName = filename.replace("\"", "").replace("\r", "").replace("\n", "")
        val mime = contentResolver.getType(uri) ?: "application/octet-stream"
        out.write("--$boundary\r\nContent-Disposition: form-data; name=\"$field\"; filename=\"$safeName\"\r\nContent-Type: $mime\r\n\r\n".toByteArray(Charsets.UTF_8))
        contentResolver.openInputStream(uri)?.use { input -> input.copyTo(out, 64 * 1024) }
            ?: throw IllegalStateException("Could not read selected file.")
        out.write("\r\n".toByteArray(Charsets.UTF_8))
    }

    private fun readResponse(conn: HttpURLConnection): JSONObject {
        val code = conn.responseCode
        val contentType = conn.getHeaderField("Content-Type").orEmpty()
        val stream: InputStream = if (code in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
        val body = BufferedReader(InputStreamReader(stream)).use { it.readText() }
        val endpoint = conn.url?.toString().orEmpty()
        conn.disconnect()

        val trimmed = body.trim()
        val json = try {
            JSONObject(trimmed.ifBlank { "{}" })
        } catch (_: Exception) {
            val format = if (
                contentType.contains("text/html", ignoreCase = true) ||
                trimmed.startsWith("<!DOCTYPE", ignoreCase = true) ||
                trimmed.startsWith("<html", ignoreCase = true)
            ) "HTML" else "non-JSON"
            val preview = trimmed.replace(Regex("\\s+"), " ").take(220)
            throw IllegalStateException(
                "Server returned $format instead of JSON (HTTP $code) from $endpoint. $preview"
            )
        }

        if (code !in 200..299) {
            throw IllegalStateException(json.optString("error").ifBlank { "Server returned HTTP $code" })
        }
        return json
    }

    private fun getJson(endpoint: String): JSONObject {
        val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"; connectTimeout = 20000; readTimeout = 30000
        }
        return readResponse(conn)
    }

    private fun downloadApk(downloadUrl: String, appName: String) {
        try {
            val uri = Uri.parse(downloadUrl)
            if (uri.scheme != "https") {
                Toast.makeText(this, "Invalid APK download link.", Toast.LENGTH_LONG).show()
                return
            }
            val safeName = appName.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "app" }
            val request = DownloadManager.Request(uri)
                .setTitle("$appName APK")
                .setDescription("Downloading your APK")
                .setMimeType("application/vnd.android.package-archive")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setAllowedOverMetered(true)
                .setAllowedOverRoaming(false)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "$safeName.apk")
            val manager = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
            manager.enqueue(request)
            Toast.makeText(this, "APK download started. Check Downloads / notifications.", Toast.LENGTH_LONG).show()
        } catch (e: Exception) {
            Toast.makeText(this, "Could not start download: " + (e.localizedMessage ?: "Try again."), Toast.LENGTH_LONG).show()
        }
    }

    private fun saveHistory(name: String, id: String, state: String, download: String, configJson: String = "") {
        val list = try { JSONArray(prefs.getString("history", "[]")) } catch (_: Exception) { JSONArray() }
        val next = JSONArray().put(JSONObject().put("name", name).put("id", id).put("state", state)
            .put("download", download).put("time", System.currentTimeMillis()))
        for (i in 0 until minOf(list.length(), 19)) next.put(list.getJSONObject(i))
        prefs.edit().putString("history", next.toString()).apply()
        val uid = FirebaseAuth.getInstance().currentUser?.uid
        if (uid != null) {
            val record = hashMapOf<String, Any>(
                "name" to name, "requestId" to id, "state" to state,
                "downloadUrl" to download, "updatedAt" to FieldValue.serverTimestamp()
            )
            if (configJson.isNotBlank()) record["configJson"] = configJson
            FirebaseFirestore.getInstance().collection("users").document(uid)
                .collection("projects").document(id)
                .set(record, com.google.firebase.firestore.SetOptions.merge())
        }
    }

    private fun renderHistory(parent: LinearLayout) {
        val list = try { JSONArray(prefs.getString("history", "[]")) } catch (_: Exception) { JSONArray() }
        if (list.length() == 0) {
            parent.addView(text("No builds yet. Your recent builds will appear here.", 12f, Color.rgb(169, 181, 201)))
            return
        }
        for (i in 0 until list.length()) {
            val item = list.optJSONObject(i) ?: continue
            val row = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, dp(8), 0, dp(8)) }
            row.addView(text(item.optString("name"), 14f))
            row.addView(text(item.optString("state").uppercase() + " • " + item.optString("id"), 11f, Color.rgb(169, 181, 201)))
            val link = item.optString("download")
            if (link.isNotBlank()) row.addView(button("Download APK") { downloadApk(link, "app") })
            parent.addView(row)
            if (i < list.length() - 1) {
                val line = View(this).apply { setBackgroundColor(Color.rgb(48, 61, 82)) }
                parent.addView(line, LinearLayout.LayoutParams(-1, dp(1)))
            }
        }
    }


    private fun loadCloudHistory() {
        val uid = FirebaseAuth.getInstance().currentUser?.uid ?: return
        FirebaseFirestore.getInstance().collection("users").document(uid)
            .collection("projects").orderBy("updatedAt", com.google.firebase.firestore.Query.Direction.DESCENDING)
            .limit(20).get().addOnSuccessListener { snapshot ->
                val parent = root.getChildAt(root.childCount - 2) as? LinearLayout ?: return@addOnSuccessListener
                parent.removeAllViews()
                parent.addView(text("Recent builds", 17f))
                addGap(parent, 12)
                if (snapshot.isEmpty) {
                    renderHistory(parent)
                } else {
                    for (doc in snapshot.documents) {
                        val row = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, dp(8), 0, dp(8)) }
                        row.addView(text(doc.getString("name") ?: "Unnamed app", 14f))
                        row.addView(text((doc.getString("state") ?: "saved").uppercase() + " • " + doc.id, 11f, Color.rgb(169, 181, 201)))
                        val link = doc.getString("downloadUrl").orEmpty()
                        if (link.isNotBlank()) row.addView(button("Download APK") { downloadApk(link, "app") })
                        parent.addView(row)
                    }
                }
            }
    }

    private fun refreshHistory() {
        val parent = root.getChildAt(root.childCount - 2) as? LinearLayout ?: return
        parent.removeAllViews()
        parent.addView(text("Recent builds", 17f))
        addGap(parent, 12)
        renderHistory(parent)
    }

    override fun onDestroy() {
        worker.shutdownNow()
        super.onDestroy()
    }
}
