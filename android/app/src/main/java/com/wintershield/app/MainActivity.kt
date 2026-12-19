package com.wintershield.app

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.wintershield.app.auth.AuthRepository
import com.wintershield.app.auth.AuthStatus
import com.wintershield.app.auth.AuthUiState
import com.wintershield.app.auth.RemoteException
import com.wintershield.app.offline.HelpRequestRepository
import com.wintershield.app.offline.HelpRequestSyncWorker
import com.wintershield.app.ui.WinterShieldApp
import com.wintershield.app.ui.WorkspaceScreen
import com.wintershield.app.ui.theme.WinterShieldTheme
import org.json.JSONException
import java.io.IOException
import java.security.GeneralSecurityException
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {
    private val authExecutor = Executors.newSingleThreadExecutor()
    private lateinit var authRepository: AuthRepository
    private var authState by mutableStateOf(AuthUiState.Loading)
    private var authBusy by mutableStateOf(false)
    private var queuedAuthOperations = 0
    private var workspaceOpen by mutableStateOf(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        authRepository = AuthRepository(applicationContext)
        HelpRequestSyncWorker.schedule(applicationContext)
        setContent {
            WinterShieldTheme {
                if (workspaceOpen) {
                    val profile = authState.profile
                    if (profile != null) {
                        WorkspaceScreen(
                            profile = profile,
                            accessToken = authRepository.readAccessToken(),
                            repository = HelpRequestRepository(applicationContext),
                            onBack = { workspaceOpen = false }
                        )
                    } else {
                        workspaceOpen = false
                    }
                } else {
                    WinterShieldApp(
                        authState = authState,
                        authBusy = authBusy,
                        onOpenBleConsole = {
                            startActivity(Intent(this, BleDemoActivity::class.java))
                        },
                        onSignIn = ::startGoogleSignIn,
                        onSignOut = {
                            executeAuthOperation(operation = authRepository::signOut)
                        },
                        onRefreshAccount = {
                            executeAuthOperation(operation = authRepository::refreshProfile)
                        },
                        onOpenWorkspace = { workspaceOpen = true }
                    )
                }
            }
        }
        handleIncomingIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    override fun onDestroy() {
        authExecutor.shutdown()
        super.onDestroy()
    }

    private fun handleIncomingIntent(intent: Intent?) {
        val callback = intent?.data
        if (callback != null && authRepository.isOAuthCallback(callback)) {
            executeAuthOperation(
                allowQueue = true,
                operation = { authRepository.completeGoogleSignIn(callback) }
            )
        } else if (authState.status == AuthStatus.LOADING) {
            executeAuthOperation(operation = authRepository::restoreSession)
        }
    }

    private fun startGoogleSignIn() {
        if (authBusy) return
        if (!authRepository.isConfigured) {
            authState = AuthUiState(
                AuthStatus.UNCONFIGURED,
                message = "Supabase URL, public anon key, and HTTPS API origin must be configured for this Android build."
            )
            return
        }

        authBusy = true
        authExecutor.execute {
            val authorizationUri = try {
                authRepository.createGoogleAuthorizationUri()
            } catch (error: GeneralSecurityException) {
                runOnUiThread { finishSignInStart(error) }
                return@execute
            } catch (error: JSONException) {
                runOnUiThread { finishSignInStart(error) }
                return@execute
            } catch (error: IllegalStateException) {
                runOnUiThread { finishSignInStart(error) }
                return@execute
            } catch (error: IllegalArgumentException) {
                runOnUiThread { finishSignInStart(error) }
                return@execute
            } catch (error: SecurityException) {
                runOnUiThread { finishSignInStart(error) }
                return@execute
            }

            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                try {
                    startActivity(
                        Intent(Intent.ACTION_VIEW, authorizationUri)
                            .addCategory(Intent.CATEGORY_BROWSABLE)
                    )
                    authBusy = false
                } catch (error: ActivityNotFoundException) {
                    cancelPendingSignIn(
                        "No system browser is available to complete sign-in."
                    )
                } catch (error: SecurityException) {
                    cancelPendingSignIn(
                        "The system browser could not be opened for sign-in."
                    )
                }
            }
        }
    }

    private fun finishSignInStart(error: Exception) {
        if (isFinishing || isDestroyed) return
        authBusy = false
        authState = authFailureState(error)
    }

    private fun cancelPendingSignIn(message: String) {
        authBusy = true
        authExecutor.execute {
            val errorMessage = try {
                authRepository.cancelGoogleSignIn()
                message
            } catch (error: GeneralSecurityException) {
                "The browser could not be opened and pending sign-in data could not be cleared."
            } catch (error: IllegalStateException) {
                error.message ?: "Unable to clear the pending sign-in."
            }
            runOnUiThread {
                if (!isFinishing && !isDestroyed) {
                    authState = AuthUiState(AuthStatus.ERROR, message = errorMessage)
                    authBusy = false
                }
            }
        }
    }

    private fun executeAuthOperation(
        allowQueue: Boolean = false,
        operation: () -> AuthUiState
    ) {
        if (authBusy && !allowQueue) return
        queuedAuthOperations += 1
        authBusy = true
        authExecutor.execute {
            val result = try {
                operation()
            } catch (error: IOException) {
                AuthUiState(
                    AuthStatus.SERVICE_UNAVAILABLE,
                    message = "A secure authentication or WinterShield API request could not be completed."
                )
            } catch (error: RemoteException) {
                AuthUiState(AuthStatus.SERVICE_UNAVAILABLE, message = error.message)
            } catch (error: GeneralSecurityException) {
                AuthUiState(
                    AuthStatus.ERROR,
                    message = "Secure authentication storage is unavailable on this device."
                )
            } catch (error: JSONException) {
                AuthUiState(
                    AuthStatus.ERROR,
                    message = "Stored authentication data is invalid and could not be processed."
                )
            } catch (error: IllegalStateException) {
                AuthUiState(AuthStatus.ERROR, message = error.message)
            } catch (error: IllegalArgumentException) {
                AuthUiState(AuthStatus.ERROR, message = error.message)
            } catch (error: SecurityException) {
                AuthUiState(
                    AuthStatus.ERROR,
                    message = "The operating system denied access to secure authentication data."
                )
            }
            runOnUiThread {
                queuedAuthOperations -= 1
                if (!isFinishing && !isDestroyed) {
                    authState = result
                    authBusy = queuedAuthOperations > 0
                }
            }
        }
    }

    private fun authFailureState(error: Exception): AuthUiState =
        when (error) {
            is GeneralSecurityException -> AuthUiState(
                AuthStatus.ERROR,
                message = "Secure authentication storage is unavailable on this device."
            )
            is JSONException -> AuthUiState(
                AuthStatus.ERROR,
                message = "Unable to prepare a secure sign-in request."
            )
            else -> AuthUiState(
                AuthStatus.ERROR,
                message = error.message ?: "Unable to prepare a secure sign-in request."
            )
        }
}
