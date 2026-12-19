package com.wintershield.app.api

data class HelpRequestView(
    val id: String,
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
    val assignments: List<HelpRequestAssignmentView> = emptyList(),
    val verificationRecords: List<VerificationRecordView>? = null
)

data class HelpRequestAssignmentView(
    val id: String,
    val requestId: String,
    val organisationId: String?,
    val responderId: String?,
    val assignmentStatus: String,
    val assignedById: String?,
    val notes: String?,
    val assignedAt: String,
    val updatedAt: String
)

data class VerificationRecordView(
    val id: String,
    val requestId: String,
    val organisationId: String?,
    val verifierId: String?,
    val outcome: String,
    val notes: String,
    val createdAt: String
)

data class RequestStatusHistoryView(
    val id: String,
    val requestId: String,
    val track: String,
    val previousStatus: String,
    val newStatus: String,
    val reason: String,
    val createdAt: String
)

object HelpRequestContract {
    val categories = listOf(
        "HEATING_SHELTER",
        "MEDICAL_ASSISTANCE",
        "FOOD_WATER",
        "POWER_OUTAGE",
        "MOBILITY_TRANSPORT",
        "WELLBEING_CHECK",
        "OTHER"
    )
    val priorities = listOf("LOW", "MEDIUM", "HIGH", "CRITICAL")
    val assistanceStatuses = listOf(
        "NOT_ASSIGNED",
        "ASSIGNED",
        "IN_PROGRESS",
        "RESOLVED",
        "UNABLE_TO_PROVIDE"
    )
    val verificationStatuses = listOf(
        "SUBMITTED",
        "UNDER_REVIEW",
        "CONFIRMED",
        "UNABLE_TO_VERIFY"
    )
}
