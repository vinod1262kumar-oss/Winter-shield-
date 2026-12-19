package com.wintershield.app.auth

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkspacePolicyTest {
    @Test
    fun inactiveAccountCannotEnterResidentWorkspace() {
        val profile = ServerProfile(
            id = "00000000-0000-4000-8000-000000000001",
            displayName = "Resident",
            role = "RESIDENT",
            accountStatus = "SUSPENDED",
            organisationId = null,
            organisationApprovalStatus = null
        )
        assertFalse(WorkspacePolicy.residentActionsAllowed(profile))
        assertTrue(WorkspacePolicy.routeProfile(profile) == AuthStatus.INACTIVE)
    }

    @Test
    fun unapprovedOrganisationCannotUseRestrictedActions() {
        val profile = ServerProfile(
            id = "00000000-0000-4000-8000-000000000002",
            displayName = "Organisation",
            role = "ORG_ADMIN",
            accountStatus = "ACTIVE",
            organisationId = "00000000-0000-4000-8000-000000000003",
            organisationApprovalStatus = "PENDING"
        )
        assertFalse(WorkspacePolicy.organisationActionsAllowed(profile))
        assertTrue(WorkspacePolicy.routeProfile(profile) == AuthStatus.ORGANISATION_PENDING)
    }

    @Test
    fun unapprovedResponderOrganisationCannotUpdateRequests() {
        val profile = ServerProfile(
            id = "00000000-0000-4000-8000-000000000004",
            displayName = "Responder",
            role = "RESPONDER",
            accountStatus = "ACTIVE",
            organisationId = "00000000-0000-4000-8000-000000000005",
            organisationApprovalStatus = "REJECTED"
        )
        assertFalse(WorkspacePolicy.responderActionsAllowed(profile))
    }

    @Test
    fun approvedResidentCanSubmitThroughResidentPolicy() {
        val profile = ServerProfile(
            id = "00000000-0000-4000-8000-000000000006",
            displayName = "Resident",
            role = "RESIDENT",
            accountStatus = "ACTIVE",
            organisationId = null,
            organisationApprovalStatus = null
        )
        assertTrue(WorkspacePolicy.residentActionsAllowed(profile))
        assertTrue(WorkspacePolicy.routeProfile(profile) == AuthStatus.SIGNED_IN)
    }
}
