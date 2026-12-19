package com.wintershield.app.api

import android.net.Uri
import com.wintershield.app.BuildConfig
import com.wintershield.app.auth.RemoteException
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.IOException
import java.io.InputStream
import java.io.InputStreamReader
import java.net.URL
import javax.net.ssl.HttpsURLConnection

class HelpRequestApi {
    private val baseUrl = BuildConfig.API_BASE_URL.trim().trimEnd('/')

    @Throws(IOException::class, RemoteException::class)
    fun list(accessToken: String): List<HelpRequestView> =
        parseList(request("/api/v1/help-requests?limit=100&offset=0", "GET", accessToken))

    @Throws(IOException::class, RemoteException::class)
    fun create(
        accessToken: String,
        category: String,
        description: String,
        approximateLocation: String,
        contactInfo: String?,
        priority: String
    ): HelpRequestView {
        val body = JSONObject()
            .put("category", category)
            .put("description", description)
            .put("approximateLocation", approximateLocation)
            .put("priority", priority)
        if (contactInfo != null) body.put("contactInfo", contactInfo)
        val response = request("/api/v1/help-requests", "POST", accessToken, body)
        return parseOne(response)
    }

    @Throws(IOException::class, RemoteException::class)
    fun history(accessToken: String, requestId: String): List<RequestStatusHistoryView> =
        parseHistory(request("/api/v1/help-requests/$requestId/history", "GET", accessToken))

    @Throws(IOException::class, RemoteException::class)
    fun assistanceStatus(
        accessToken: String,
        requestId: String,
        assistanceStatus: String,
        assignmentStatus: String?,
        reason: String,
        notes: String?
    ): HelpRequestView {
        val body = JSONObject()
            .put("assistanceStatus", assistanceStatus)
            .put("reason", reason)
        if (assignmentStatus != null) body.put("assignmentStatus", assignmentStatus)
        if (notes != null) body.put("notes", notes)
        return parseOne(
            request("/api/v1/help-requests/$requestId/assistance", "PATCH", accessToken, body)
        )
    }

    @Throws(IOException::class, RemoteException::class)
    fun verification(
        accessToken: String,
        requestId: String,
        outcome: String,
        notes: String,
        reason: String?
    ): HelpRequestView {
        val body = JSONObject().put("outcome", outcome).put("notes", notes)
        if (reason != null) body.put("reason", reason)
        return parseOne(
            request("/api/v1/help-requests/$requestId/verification", "POST", accessToken, body)
        )
    }

    private fun request(
        path: String,
        method: String,
        accessToken: String,
        body: JSONObject? = null
    ): JSONObject {
        val uri = Uri.parse("$baseUrl$path")
        require(
            uri.scheme == "https" &&
                uri.host != null &&
                uri.userInfo == null
        ) { "The WinterShield API origin must use HTTPS." }
        val connection = URL(uri.toString()).openConnection() as HttpsURLConnection
        connection.requestMethod = method
        connection.connectTimeout = 15_000
        connection.readTimeout = 15_000
        connection.instanceFollowRedirects = false
        connection.useCaches = false
        connection.setRequestProperty("Accept", "application/json")
        connection.setRequestProperty("Authorization", "Bearer $accessToken")
        if (body != null) {
            connection.setRequestProperty("Content-Type", "application/json")
        }
        val response = try {
            if (body != null) {
                connection.doOutput = true
                connection.outputStream.bufferedWriter(Charsets.UTF_8).use {
                    it.write(body.toString())
                }
            }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.use(::readResponse) ?: ""
            if (status !in 200..299) throw remoteException(status, text)
            JSONObject(text)
        } finally {
            connection.disconnect()
        }
        return response
    }

    private fun parseOne(root: JSONObject): HelpRequestView =
        parseRequest(root.optJSONObject("data") ?: throw IOException("Missing data in API response"))

    private fun parseList(root: JSONObject): List<HelpRequestView> {
        val data = root.optJSONArray("data") ?: throw IOException("Missing data in API response")
        return List(data.length()) { parseRequest(data.getJSONObject(it)) }
    }

    private fun parseHistory(root: JSONObject): List<RequestStatusHistoryView> {
        val data = root.optJSONArray("data") ?: throw IOException("Missing data in API response")
        return List(data.length()) {
            val item = data.getJSONObject(it)
            RequestStatusHistoryView(
                id = item.getString("id"),
                requestId = item.getString("requestId"),
                track = item.getString("track"),
                previousStatus = item.getString("previousStatus"),
                newStatus = item.getString("newStatus"),
                reason = item.getString("reason"),
                createdAt = item.getString("createdAt")
            )
        }
    }

    private fun parseRequest(item: JSONObject): HelpRequestView {
        val assignments = item.optJSONArray("assignments")?.let { array ->
            List(array.length()) { index ->
                val assignment = array.getJSONObject(index)
                HelpRequestAssignmentView(
                    id = assignment.getString("id"),
                    requestId = assignment.getString("requestId"),
                    organisationId = assignment.optNullableString("organisationId"),
                    responderId = assignment.optNullableString("responderId"),
                    assignmentStatus = assignment.getString("assignmentStatus"),
                    assignedById = assignment.optNullableString("assignedById"),
                    notes = assignment.optNullableString("notes"),
                    assignedAt = assignment.getString("assignedAt"),
                    updatedAt = assignment.getString("updatedAt")
                )
            }
        }.orEmpty()
        val verificationRecords = item.optJSONArray("verificationRecords")?.let { array ->
            List(array.length()) { index ->
                val record = array.getJSONObject(index)
                VerificationRecordView(
                    id = record.getString("id"),
                    requestId = record.getString("requestId"),
                    organisationId = record.optNullableString("organisationId"),
                    verifierId = record.optNullableString("verifierId"),
                    outcome = record.getString("outcome"),
                    notes = record.getString("notes"),
                    createdAt = record.getString("createdAt")
                )
            }
        }
        return HelpRequestView(
            id = item.getString("id"),
            residentId = item.getString("residentId"),
            category = item.getString("category"),
            description = item.getString("description"),
            approximateLocation = item.getString("approximateLocation"),
            contactInfo = item.optNullableString("contactInfo"),
            priority = item.getString("priority"),
            verificationStatus = item.getString("verificationStatus"),
            assistanceStatus = item.getString("assistanceStatus"),
            createdAt = item.getString("createdAt"),
            updatedAt = item.getString("updatedAt"),
            dispatchNotice = item.optString("dispatchNotice"),
            assignments = assignments,
            verificationRecords = verificationRecords
        )
    }

    private fun readResponse(input: InputStream): String {
        val reader = BufferedReader(InputStreamReader(input, Charsets.UTF_8))
        return reader.use { it.readText().take(256 * 1024) }
    }

    private fun remoteException(status: Int, body: String): RemoteException {
        val root = try { JSONObject(body) } catch (_: Exception) { null }
        val error = root?.optJSONObject("error")
        val code = error?.optString("code")?.takeIf { it.isNotBlank() }
            ?: root?.optString("code")?.takeIf { it.isNotBlank() }
            ?: "HTTP_$status"
        val message = error?.optString("message")?.takeIf { it.isNotBlank() }
            ?: root?.optString("message")?.takeIf { it.isNotBlank() }
            ?: "The WinterShield API returned HTTP $status."
        return RemoteException(status, code, message)
    }

    private fun JSONObject.optNullableString(name: String): String? =
        opt(name)?.takeUnless { it == JSONObject.NULL }?.toString()
}
