package com.theapkcreator.app

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.GoogleAuthProvider

class MainActivity : AppCompatActivity() {
    private lateinit var auth: FirebaseAuth
    private lateinit var status: TextView

    private val googleSignInLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val task = GoogleSignIn.getSignedInAccountFromIntent(result.data)
            try {
                val account = task.getResult(com.google.android.gms.common.api.ApiException::class.java)
                if (result.resultCode != Activity.RESULT_OK) {
                    status.text = "Google sign-in returned an unexpected result. Please try again."
                    return@registerForActivityResult
                }

                val idToken = account.idToken
                if (idToken.isNullOrBlank()) {
                    status.text = "Google sign-in returned no ID token. Check the Web OAuth client configuration."
                    return@registerForActivityResult
                }

                val credential = GoogleAuthProvider.getCredential(idToken, null)
                auth.signInWithCredential(credential)
                    .addOnCompleteListener(this) { signInTask ->
                        if (signInTask.isSuccessful) {
                            showSignedInState()
                        } else {
                            status.text = "Firebase sign-in failed: ${signInTask.exception?.localizedMessage ?: "Please try again."}"
                        }
                    }
            } catch (error: com.google.android.gms.common.api.ApiException) {
                status.text = "Google error code: ${error.statusCode}. ${error.statusMessage ?: error.localizedMessage ?: "Please try again."}"
            } catch (error: Exception) {
                status.text = "Google sign-in error: ${error.localizedMessage ?: "Please try again."}"
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        auth = FirebaseAuth.getInstance()
        render()
    }

    private fun render() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(32, 32, 32, 32)
            setBackgroundColor(android.graphics.Color.BLACK)
        }

        val heading = TextView(this).apply {
            text = "The APK Creator"
            textSize = 28f
            setTextColor(android.graphics.Color.WHITE)
            gravity = Gravity.CENTER
        }

        status = TextView(this).apply {
            text = "Sign in to continue."
            textSize = 15f
            setTextColor(android.graphics.Color.rgb(138, 138, 138))
            gravity = Gravity.CENTER
            setPadding(0, 24, 0, 24)
        }

        val signIn = Button(this).apply {
            text = "Continue with Google"
            setOnClickListener { startGoogleSignIn() }
        }

        val signOut = Button(this).apply {
            text = "Sign out"
            setOnClickListener {
                auth.signOut()
                GoogleSignIn.getClient(this@MainActivity, googleOptions()).signOut()
                    .addOnCompleteListener { status.text = "Signed out." }
            }
        }

        root.addView(heading)
        root.addView(status)
        root.addView(signIn)
        root.addView(signOut)
        setContentView(root)

        if (auth.currentUser != null) showSignedInState()
    }

    private fun googleOptions(): GoogleSignInOptions {
        val resourceId = resources.getIdentifier("default_web_client_id", "string", packageName)
        val webClientId = if (resourceId != 0) getString(resourceId) else ""
        return GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestEmail()
            .apply {
                if (webClientId.isNotBlank()) requestIdToken(webClientId)
            }
            .build()
    }

    private fun startGoogleSignIn() {
        val resourceId = resources.getIdentifier("default_web_client_id", "string", packageName)
        if (resourceId == 0 || getString(resourceId).isBlank()) {
            status.text = "Firebase is linked, but Google OAuth client details are missing. Download a fresh google-services.json after enabling Google sign-in and adding the app SHA fingerprints."
            return
        }
        val client = GoogleSignIn.getClient(this, googleOptions())
        googleSignInLauncher.launch(client.signInIntent)
    }

    private fun showSignedInState() {
        if (auth.currentUser == null) return
        startActivity(Intent(this, DashboardActivity::class.java))
        finish()
    }
}
