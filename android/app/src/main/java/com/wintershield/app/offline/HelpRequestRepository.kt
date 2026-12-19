package com.wintershield.app.offline

import android.content.Context
import com.wintershield.app.api.HelpRequestApi
import com.wintershield.app.api.HelpRequestView
import com.wintershield.app.auth.RemoteException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import java.io.IOException
import java.util.UUID

class HelpRequestRepository(context: Context) {
    private val dao = WinterShieldDatabase.get(context).helpRequestDao()
    private val api = HelpRequestApi()

    fun observeRequests(): Flow<List<HelpRequestEntity>> = dao.observeRequests()
    fun observeOutbox(): Flow<List<HelpRequestOutboxEntity>> = dao.observeOutbox()

    suspend fun refresh(accessToken: String) {
        val requests = withContext(Dispatchers.IO) { api.list(accessToken) }
        dao.upsertRequests(requests.map(::toEntity))
    }

    suspend fun createLocally(
        category: String,
        description: String,
        approximateLocation: String,
        contactInfo: String?,
        priority: String
    ) {
        dao.insertOutbox(
            HelpRequestOutboxEntity(
                localId = UUID.randomUUID().toString(),
                category = category,
                description = description,
                approximateLocation = approximateLocation,
                contactInfo = contactInfo,
                priority = priority,
                syncStatus = "PENDING",
                retryCount = 0,
                lastError = null,
                createdAtEpochSeconds = System.currentTimeMillis() / 1000L
            )
        )
    }

    suspend fun synchronize(accessToken: String): Int =
        withContext(Dispatchers.IO) {
            var synchronized = 0
            for (item in dao.pendingOutbox()) {
                try {
                    val created = api.create(
                        accessToken,
                        item.category,
                        item.description,
                        item.approximateLocation,
                        item.contactInfo,
                        item.priority
                    )
                    dao.upsertRequests(listOf(toEntity(created)))
                    dao.deleteOutbox(item.localId)
                    synchronized++
                } catch (error: IOException) {
                    dao.updateOutbox(
                        item.copy(
                            syncStatus = "AMBIGUOUS",
                            retryCount = item.retryCount + 1,
                            lastError = "Network response was lost; automatic retry disabled to avoid duplicate submission"
                        )
                    )
                } catch (error: RemoteException) {
                    dao.updateOutbox(
                        item.copy(
                            syncStatus = "FAILED",
                            retryCount = item.retryCount + 1,
                            lastError = error.code
                        )
                    )
                }
            }
            synchronized
        }

    private fun toEntity(request: HelpRequestView) =
        HelpRequestEntity(
            id = request.id,
            residentId = request.residentId,
            category = request.category,
            description = request.description,
            approximateLocation = request.approximateLocation,
            contactInfo = request.contactInfo,
            priority = request.priority,
            verificationStatus = request.verificationStatus,
            assistanceStatus = request.assistanceStatus,
            createdAt = request.createdAt,
            updatedAt = request.updatedAt,
            dispatchNotice = request.dispatchNotice,
            syncStatus = "SYNCHRONIZED",
            cachedAtEpochSeconds = System.currentTimeMillis() / 1000L
        )
}
