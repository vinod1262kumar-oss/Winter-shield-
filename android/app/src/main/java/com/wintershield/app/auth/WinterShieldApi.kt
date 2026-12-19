package com.wintershield.app.auth

import android.net.Uri
import com.wintershield.app.BuildConfig
import org.json.JSONException
import org.json.JSONObject
import java.io.BufferedReader
import java.io.IOException
import java.io.InputStream
import java.io.InputStreamReader
import java.net.URL
import javax.net.ssl.HttpsURLConnection

internal data class RemoteResponse(val status: Int, val body: String)

internal class RemoteException(
    val httpStatus: Int,
    val code: String,
    override val message: String
) : Exception(message)

internal class WinterShieldApi {
    private val supabaseUrl = BuildConfig.SUPABASE_URL.trim().trimEnd('/')
    private val supabaseAnonKey = BuildConfig.SUPABASE_ANON_KEY.trim()
    private val apiBaseUrl = BuildConfig.API_BASE_URL.trim().trimEnd('/')

    val supabaseConfigured: Boolean
        get() {
            val uri = Uri.parse(supabaseUrl)
            return uri.scheme == "https" &&
                !uri.host.isNullOrBlank() &&
                uri.userInfo == null &&
                (uri.path.isNullOrEmpty() || uri.path == "/") &&
                uri.query == null &&
                uri.fragment == null &&
                supabaseAnonKey.isNotEmpty()
        }

    val apiConfigured: Boolean
        get() {
            val uri = Uri.parse(apiBaseUrl)
            return uri.scheme == "https" &&
                !uri.host.isNullOrBlank() &&
                uri.userInfo == null &&
                uri.path.isNullOrEmpty() &&
                uri.query == null &&
                uri.fragment == null
        }

    fun authorizationUri(
        redirectUri: String,
        state: String,
        codeChallenge: String
    ): Uri {
        require(supabaseConfigured) { "Supabase public authentication configuration is missing." }
        return Uri.parse("$supabaseUrl/auth/v1/authorize")
            .buildUpon()
            .appendQueryParameter("provider", "google")
            .appendQueryParameter("redirect_to", redirectUri)
            .appendQueryParameter("code_challenge", codeChallenge)
            .appendQueryParameter("code_challenge_method", "s256")
            .appendQueryParameter("state", state)
            .build()
    }

    @Throws(IOException::class, JSONException::class, RemoteException::class)
    fun exchangeCode(authCode: String, codeVerifier: String): SupabaseSession {
        val response = supabaseRequest(
            path = "/token?grant_type=pkce",
            method = "POST",
            body = JSONObject()
                .put("auth_code", authCode)
                .put("code_verifier", codeVerifier)
        )
        return parseSession(requireSuccess(response))
    }

    @Throws(IOException::class, JSONException::class, RemoteException::class)
    fun refreshSession(refreshToken: String): SupabaseSession {
        val response = supabaseRequest(
            path = "/token?grant_type=refresh_token",
            method = "POST",
            body = JSONObject().put("refresh_token", refreshToken)
        )
        return parseSession(requireSuccess(response))
    }

    @Throws(IOException::class, RemoteException::class)
    fun signOut(accessToken: String) {
        val response = supabaseRequest(
            path = "/logout",
            method = "POST",
            accessToken = accessToken
        )
        if (response.status !in 200..299) {
            throw remoteException(response)
        }
    }

    @Throws(IOException::class, RemoteException::class)
    fun getCurrentProfile(accessToken: String): RemoteResponse {
        if (!apiConfigured) {
            throw IllegalStateException("The configured WinterShield API origin must be an HTTPS origin.")
        }
        val uri = Uri.parse("$apiBaseUrl/api/v1/me")
        val response = request(
            uri = uri,
            method = "GET",
            headers = mapOf(
                "Accept" to "application/json",
                "Authorization" to "Bearer $accessToken"
            )
        )
        if (response.status in 200..299) {
            return response
        }
        throw remoteException(response)
    }

    private fun supabaseRequest(
        path: String,
        method: String,
        body: JSONObject? = null,
        accessToken: String? = null
    ): RemoteResponse {
        require(supabaseConfigured) { "Supabase public authentication configuration is missing." }
        val uri = Uri.parse("$supabaseUrl/auth/v1$path")
        val headers = mutableMapOf(
            "Accept" to "application/json",
            "apikey" to supabaseAnonKey
        )
        if (accessToken != null) {
            headers["Authorization"] = "Bearer $accessToken"
        }
        if (body != null) {
            headers["Content-Type"] = "application/json"
        }
        val response = request(uri, method, headers, body?.toString())
        if (response.status in 200..299) {
            return response
        }
        throw remoteException(response)
    }

    private fun request(
        uri: Uri,
        method: String,
        headers: Map<String, String>,
        body: String? = null
    ): RemoteResponse {
        if (uri.scheme != "https" || uri.host.isNullOrBlank() || uri.userInfo != null) {
            throw IllegalArgumentException("Only HTTPS authentication and API URLs are permitted.")
        }
        val connection = URL(uri.toString()).openConnection() as? HttpsURLConnection
            ?: throw IllegalArgumentException("The configured URL is not an HTTPS connection.")
        connection.requestMethod = method
        connection.connectTimeout = CONNECT_TIMEOUT_MS
        connection.readTimeout = READ_TIMEOUT_MS
        connection.instanceFollowRedirects = false
        connection.useCaches = false
        headers.forEach { (name, value) -> connection.setRequestProperty(name, value) }
        return try {
            if (body != null) {
                connection.doOutput = true
                connection.outputStream.bufferedWriter(Charsets.UTF_8).use { it.write(body) }
            }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            RemoteResponse(status, stream?.use(::readResponse) ?: "")
        } finally {
            connection.disconnect()
        }
    }

    private fun readResponse(input: InputStream): String {
        val output = StringBuilder()
        BufferedReader(InputStreamReader(input, Charsets.UTF_8)).use { reader ->
            val buffer = CharArray(RESPONSE_LIMIT_CHARS)
            while (true) {
                val count = reader.read(buffer)
                if (count < 0) {
                    break
                }
                if (output.length + count > RESPONSE_LIMIT_CHARS) {
                    throw IOException("The authentication server response exceeded the size limit.")
                }
                output.append(buffer, 0, count)
            }
        }
        return output.toString()
    }

    private fun requireSuccess(response: RemoteResponse): JSONObject {
        if (response.status !in 200..299) {
            throw remoteException(response)
        }
        return try {
            JSONObject(response.body)
        } catch (error: JSONException) {
            throw JSONException("The authentication server returned an invalid session response.")
                .also { it.initCause(error) }
        }
    }

    private fun parseSession(json: JSONObject): SupabaseSession {
        val accessToken = json.getString("access_token").trim()
        val refreshToken = json.getString("refresh_token").trim()
        val expiresIn = json.getLong("expires_in")
        if (accessToken.isEmpty() || refreshToken.isEmpty() || expiresIn <= 0) {
            throw JSONException("The authentication server returned an incomplete session.")
        }
        val expiresAt = json.optLong(
            "expires_at",
            System.currentTimeMillis() / 1000L + expiresIn
        )
        if (expiresAt <= 0) {
            throw JSONException("The authentication server returned an invalid session expiry.")
        }
        return SupabaseSession(accessToken, refreshToken, expiresAt)
    }

    private fun remoteException(response: RemoteResponse): RemoteException {
        val body = try {
            JSONObject(response.body)
        } catch (_: JSONException) {
            null
        }
        val nestedError = body?.optJSONObject("error")
        val code = nestedError?.optString("code")
            ?.takeIf { !it.isNullOrBlank() }
            ?: body?.optString("code")?.takeIf { !it.isNullOrBlank() }
            ?: "HTTP_${response.status}"
        val message = nestedError?.optString("message")
            ?.takeIf { !it.isNullOrBlank() }
            ?: body?.optString("error_description")?.takeIf { !it.isNullOrBlank() }
            ?: body?.optString("msg")?.takeIf { !it.isNullOrBlank() }
            ?: body?.optString("message")?.takeIf { !it.isNullOrBlank() }
            ?: "The authentication service returned HTTP ${response.status}."
        return RemoteException(response.status, code, message)
    }

    private companion object {
        const val CONNECT_TIMEOUT_MS = 15_000
        const val READ_TIMEOUT_MS = 15_000
        const val RESPONSE_LIMIT_CHARS = 256 * 1024
    }
}
