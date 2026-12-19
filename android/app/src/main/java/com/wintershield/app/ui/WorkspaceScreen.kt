package com.wintershield.app.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.wintershield.app.api.HelpRequestApi
import com.wintershield.app.api.HelpRequestContract
import com.wintershield.app.api.HelpRequestView
import com.wintershield.app.api.RequestStatusHistoryView
import com.wintershield.app.auth.RemoteException
import com.wintershield.app.auth.ServerProfile
import com.wintershield.app.offline.HelpRequestRepository
import com.wintershield.app.ui.components.GlassCard
import com.wintershield.app.ui.components.GlassCardBody
import com.wintershield.app.ui.components.GlassCardTitle
import com.wintershield.app.ui.components.WinterPrimaryButton
import com.wintershield.app.ui.theme.Ink
import com.wintershield.app.ui.theme.IceBorder
import com.wintershield.app.ui.theme.IceCard
import kotlinx.coroutines.launch
import java.io.IOException

@Composable
fun WorkspaceScreen(
    profile: ServerProfile,
    accessToken: String?,
    repository: HelpRequestRepository,
    onBack: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var requests by remember { mutableStateOf<List<HelpRequestView>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var message by remember { mutableStateOf<String?>(null) }
    val cachedRequests by repository.observeRequests().collectAsState(initial = emptyList())
    val outbox by repository.observeOutbox().collectAsState(initial = emptyList())
    val api = remember { HelpRequestApi() }

    suspend fun refresh() {
        if (accessToken == null) {
            loading = false
            message = "Sign in before opening workspace data."
            return
        }
        loading = true
        try {
            requests = api.list(accessToken)
            repository.refresh(accessToken)
            message = null
        } catch (error: IOException) {
            message = "Offline: showing securely cached server records."
        } catch (error: RemoteException) {
            message = if (error.httpStatus == 401 ||
                error.code == "INVALID_TOKEN" ||
                error.code == "UNAUTHENTICATED"
            ) {
                "Session expired or unauthorized. Sign in again."
            } else if (error.httpStatus == 403) {
                "Unauthorized for this action. The server denied access."
            } else {
                error.message
            }
        } catch (error: IllegalStateException) {
            message = error.message
        } finally {
            loading = false
        }
    }

    LaunchedEffect(accessToken, profile.role) { refresh() }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        TextButton(onClick = onBack) { Text("Back") }
        Text(
            text = "${profile.role.lowercase().replaceFirstChar { it.titlecase() }} workspace",
            color = Color.White,
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.SemiBold
        )
        GlassCard(modifier = Modifier.fillMaxWidth()) {
            GlassCardTitle(text = "Account")
            GlassCardBody(text = profile.displayName)
            GlassCardBody(text = "Server role: ${profile.role}")
            GlassCardBody(text = "Account status: ${profile.accountStatus}")
            profile.organisationApprovalStatus?.let {
                GlassCardBody(text = "Organisation approval: $it")
            }
        }

        if (loading) {
            GlassCard(modifier = Modifier.fillMaxWidth()) {
                GlassCardTitle(text = "Loading")
                GlassCardBody(text = "Retrieving server-authoritative workspace data.")
            }
        }
        message?.let {
            GlassCard(modifier = Modifier.fillMaxWidth()) {
                GlassCardTitle(text = "Status")
                GlassCardBody(text = it)
            }
        }

        if (profile.role == "RESIDENT") {
            ResidentRequestForm(
                accessToken = accessToken,
                repository = repository,
                onCreated = { scope.launch { refresh() } }
            )
        }

        if (profile.role == "ORG_ADMIN") {
            OrganisationWorkspace(
                profile = profile,
                accessToken = accessToken,
                api = api,
                requests = requests,
                onRefresh = { scope.launch { refresh() } }
            )
        }

        if (profile.role == "RESPONDER") {
            ResponderWorkspace(
                profile = profile,
                accessToken = accessToken,
                api = api,
                requests = requests,
                onRefresh = { scope.launch { refresh() } }
            )
        }

        val visibleRequests = requests.ifEmpty {
            cachedRequests.map { entity ->
                HelpRequestView(
                    id = entity.id,
                    residentId = entity.residentId,
                    category = entity.category,
                    description = entity.description,
                    approximateLocation = entity.approximateLocation,
                    contactInfo = entity.contactInfo,
                    priority = entity.priority,
                    verificationStatus = entity.verificationStatus,
                    assistanceStatus = entity.assistanceStatus,
                    createdAt = entity.createdAt,
                    updatedAt = entity.updatedAt,
                    dispatchNotice = entity.dispatchNotice
                )
            }
        }
        if (visibleRequests.isEmpty() && !loading) {
            GlassCard(modifier = Modifier.fillMaxWidth()) {
                GlassCardTitle(text = "No requests")
                GlassCardBody(text = "No server-confirmed or cached requests are available.")
            }
        } else {
            visibleRequests.forEach { request ->
                HelpRequestCard(request, accessToken)
            }
        }

        if (outbox.isNotEmpty()) {
            GlassCard(modifier = Modifier.fillMaxWidth()) {
                GlassCardTitle(text = "Offline request queue")
                outbox.forEach { item ->
                    GlassCardBody(
                        text = "${item.category} - ${item.syncStatus}${item.lastError?.let { ": $it" } ?: ""}",
                        modifier = Modifier.padding(top = 4.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun ResidentRequestForm(
    accessToken: String?,
    repository: HelpRequestRepository,
    onCreated: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var category by remember { mutableStateOf("HEATING_SHELTER") }
    var categoryExpanded by remember { mutableStateOf(false) }
    var description by remember { mutableStateOf("") }
    var location by remember { mutableStateOf("") }
    var contact by remember { mutableStateOf("") }
    var priority by remember { mutableStateOf("MEDIUM") }
    var priorityExpanded by remember { mutableStateOf(false) }
    var feedback by remember { mutableStateOf<String?>(null) }

    GlassCard(modifier = Modifier.fillMaxWidth()) {
        GlassCardTitle(text = "Create assistance request")
        GlassCardBody(
            text = "This request does not automatically contact emergency services. In immediate danger, contact 999/112.",
            modifier = Modifier.padding(top = 8.dp)
        )
        DropdownField(
            label = "Category",
            value = category,
            options = HelpRequestContract.categories,
            expanded = categoryExpanded,
            onExpanded = { categoryExpanded = it },
            onValue = { category = it }
        )
        OutlinedTextField(
            value = description,
            onValueChange = { description = it },
            label = { Text("Description") },
            modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
            minLines = 3
        )
        OutlinedTextField(
            value = location,
            onValueChange = { location = it },
            label = { Text("Approximate location") },
            modifier = Modifier.fillMaxWidth().padding(top = 8.dp)
        )
        OutlinedTextField(
            value = contact,
            onValueChange = { contact = it },
            label = { Text("Contact information (optional)") },
            modifier = Modifier.fillMaxWidth().padding(top = 8.dp)
        )
        DropdownField(
            label = "Priority",
            value = priority,
            options = HelpRequestContract.priorities,
            expanded = priorityExpanded,
            onExpanded = { priorityExpanded = it },
            onValue = { priority = it }
        )
        feedback?.let {
            GlassCardBody(text = it, modifier = Modifier.padding(top = 8.dp))
        }
        Spacer(Modifier.height(12.dp))
        WinterPrimaryButton(
            text = "Submit request",
            enabled = accessToken != null &&
                description.trim().length >= 10 &&
                location.trim().length >= 2,
            onClick = {
                if (accessToken == null) {
                    feedback = "Sign in is required."
                } else {
                    scope.launch {
                        try {
                            repository.createLocally(
                                category,
                                description.trim(),
                                location.trim(),
                                contact.trim().ifBlank { null },
                                priority
                            )
                            repository.synchronize(accessToken)
                            feedback = "Submission attempted once. Server confirmation is required; ambiguous submissions are not automatically retried."
                            description = ""
                            location = ""
                            contact = ""
                            onCreated()
                        } catch (error: Exception) {
                            feedback = "The request could not be queued or synchronized."
                        }
                    }
                }
            }
        )
    }
}

@Composable
private fun OrganisationWorkspace(
    profile: ServerProfile,
    accessToken: String?,
    api: HelpRequestApi,
    requests: List<HelpRequestView>,
    onRefresh: () -> Unit
) {
    val approved = profile.organisationId != null &&
        profile.organisationApprovalStatus == "APPROVED"
    GlassCard(modifier = Modifier.fillMaxWidth()) {
        GlassCardTitle(text = "Organisation")
        GlassCardBody(text = if (approved) "Approved organisation access" else "Restricted: organisation approval required")
        if (approved) {
            GlassCardBody(
                text = "Assigned-request and verification actions are available only for requests assigned to this organisation.",
                modifier = Modifier.padding(top = 8.dp)
            )
            WinterPrimaryButton(text = "Refresh assigned requests", onClick = onRefresh)
        }
    }
    if (!approved) return
    VerificationActions(
        accessToken,
        api,
        requests.filter { request ->
            request.assignments.any {
                it.organisationId == profile.organisationId &&
                    it.assignmentStatus != "DECLINED" &&
                    it.assignmentStatus != "CANCELLED"
            }
        },
        onRefresh
    )
}

@Composable
private fun ResponderWorkspace(
    profile: ServerProfile,
    accessToken: String?,
    api: HelpRequestApi,
    requests: List<HelpRequestView>,
    onRefresh: () -> Unit
) {
    val approved = profile.organisationId == null ||
        profile.organisationApprovalStatus == "APPROVED"
    GlassCard(modifier = Modifier.fillMaxWidth()) {
        GlassCardTitle(text = "Responder")
        GlassCardBody(
            text = if (approved)
                "Assigned and shared organisation requests only"
            else
                "Restricted: responder organisation is not approved"
        )
        if (approved) {
            WinterPrimaryButton(text = "Refresh assigned requests", onClick = onRefresh)
        }
    }
    if (!approved || accessToken == null) return

    val scope = rememberCoroutineScope()
    requests.forEach { request ->
        val hasAssignment = request.assignments.any {
            it.responderId == profile.id ||
                (profile.organisationId != null && it.organisationId == profile.organisationId)
        }
        if (hasAssignment) {
            var reason by remember(request.id) { mutableStateOf("") }
            GlassCard(modifier = Modifier.fillMaxWidth()) {
                GlassCardTitle(text = "Update: ${request.category}")
                OutlinedTextField(
                    value = reason,
                    onValueChange = { reason = it },
                    label = { Text("Reason (minimum 3 characters)") },
                    modifier = Modifier.fillMaxWidth()
                )
                val allowed = if (request.assistanceStatus == "NOT_ASSIGNED") {
                    listOf("ASSIGNED")
                } else if (request.assistanceStatus == "ASSIGNED") {
                    listOf("IN_PROGRESS", "UNABLE_TO_PROVIDE")
                } else if (request.assistanceStatus == "IN_PROGRESS") {
                    listOf("RESOLVED", "UNABLE_TO_PROVIDE")
                } else {
                    emptyList()
                }
                allowed.forEach { status ->
                    TextButton(onClick = {
                        scope.launch {
                            if (reason.trim().length >= 3) {
                                api.assistanceStatus(
                                    accessToken,
                                    request.id,
                                    status,
                                    null,
                                    reason.trim(),
                                    null
                                )
                                onRefresh()
                            }
                        }
                    }) {
                        Text(status)
                    }
                }
            }
        }
    }
}

@Composable
private fun VerificationActions(
    accessToken: String?,
    api: HelpRequestApi,
    requests: List<HelpRequestView>,
    onRefresh: () -> Unit
) {
    if (accessToken == null) return
    val scope = rememberCoroutineScope()
    requests.forEach { request ->
        GlassCard(modifier = Modifier.fillMaxWidth()) {
            GlassCardTitle(text = "Verification: ${request.category}")
            GlassCardBody(text = "Current: ${request.verificationStatus}")
            listOf("UNDER_REVIEW", "CONFIRMED", "UNABLE_TO_VERIFY").forEach { outcome ->
                TextButton(onClick = {
                    scope.launch {
                        api.verification(
                            accessToken,
                            request.id,
                            outcome,
                            "Recorded by an approved organisation.",
                            "Verification status updated by organisation."
                        )
                        onRefresh()
                    }
                }) { Text(outcome) }
            }
        }
    }
}

@Composable
private fun HelpRequestCard(request: HelpRequestView, accessToken: String?) {
    var history by remember(request.id) { mutableStateOf<List<RequestStatusHistoryView>?>(null) }
    var historyMessage by remember(request.id) { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val api = remember { HelpRequestApi() }
    GlassCard(modifier = Modifier.fillMaxWidth()) {
        GlassCardTitle(text = "${request.category} - ${request.priority}")
        Spacer(Modifier.height(6.dp))
        GlassCardBody(text = request.description)
        GlassCardBody(text = "Location: ${request.approximateLocation}", modifier = Modifier.padding(top = 6.dp))
        GlassCardBody(
            text = "Verification: ${request.verificationStatus} | Assistance: ${request.assistanceStatus}",
            modifier = Modifier.padding(top = 6.dp)
        )
        TextButton(onClick = {
            if (accessToken == null) {
                historyMessage = "Sign in is required to load history."
            } else {
                scope.launch {
                    try {
                        history = api.history(accessToken, request.id)
                        historyMessage = null
                    } catch (error: RemoteException) {
                        historyMessage = error.message
                    } catch (error: IOException) {
                        historyMessage = "History is unavailable while offline."
                    }
                }
            }
        }) { Text("Load history") }
        historyMessage?.let { GlassCardBody(text = it, modifier = Modifier.padding(top = 4.dp)) }
        history?.forEach { item ->
            GlassCardBody(
                text = "${item.track}: ${item.previousStatus} -> ${item.newStatus}",
                modifier = Modifier.padding(top = 4.dp)
            )
        }
    }
}

@Composable
private fun DropdownField(
    label: String,
    value: String,
    options: List<String>,
    expanded: Boolean,
    onExpanded: (Boolean) -> Unit,
    onValue: (String) -> Unit
) {
    Surface(
        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
        shape = MaterialTheme.shapes.medium,
        color = IceCard,
        border = BorderStroke(1.dp, IceBorder)
    ) {
        Column(modifier = Modifier.padding(12.dp)) {
            Text(label, color = Ink, style = MaterialTheme.typography.labelMedium)
            TextButton(onClick = { onExpanded(true) }) { Text(value) }
            DropdownMenu(expanded = expanded, onDismissRequest = { onExpanded(false) }) {
                options.forEach { option ->
                    DropdownMenuItem(
                        text = { Text(option) },
                        onClick = {
                            onValue(option)
                            onExpanded(false)
                        }
                    )
                }
            }
        }
    }
}
