package com.wintershield.app.offline

import androidx.room.Entity
import androidx.room.PrimaryKey

@Entity(tableName = "help_requests")
data class HelpRequestEntity(
    @PrimaryKey val id: String,
    val residentId: String,
    val category: String,
    val description: String,
    val approximateLocation: String,
    val contactInfo: String?,
    val priority: String,
    val verificationStatus: String,
    val assistanceStatus: String,
    val createdAt: String,
    val updatedAt: String,
    val dispatchNotice: String,
    val syncStatus: String,
    val cachedAtEpochSeconds: Long
)

@Entity(tableName = "help_request_outbox")
data class HelpRequestOutboxEntity(
    @PrimaryKey val localId: String,
    val category: String,
    val description: String,
    val approximateLocation: String,
    val contactInfo: String?,
    val priority: String,
    val syncStatus: String,
    val retryCount: Int,
    val lastError: String?,
    val createdAtEpochSeconds: Long
)
