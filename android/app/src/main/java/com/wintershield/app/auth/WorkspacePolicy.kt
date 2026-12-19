package com.wintershield.app.auth

object WorkspacePolicy {
    fun routeProfile(profile: ServerProfile): AuthStatus =
        if (profile.accountStatus != "ACTIVE") {
            AuthStatus.INACTIVE
        } else if (profile.role == "ORG_ADMIN" &&
            (profile.organisationId == null ||
                profile.organisationApprovalStatus != "APPROVED")
        ) {
            AuthStatus.ORGANISATION_PENDING
        } else if (profile.role == "RESPONDER" &&
            profile.organisationId != null &&
            profile.organisationApprovalStatus != "APPROVED")
        {
            AuthStatus.ORGANISATION_PENDING
        } else {
            AuthStatus.SIGNED_IN
        }

    fun organisationActionsAllowed(profile: ServerProfile): Boolean =
        profile.role == "ORG_ADMIN" &&
            profile.accountStatus == "ACTIVE" &&
            profile.organisationId != null &&
            profile.organisationApprovalStatus == "APPROVED"

    fun responderActionsAllowed(profile: ServerProfile): Boolean =
        profile.role == "RESPONDER" &&
            profile.accountStatus == "ACTIVE" &&
            (profile.organisationId == null ||
                profile.organisationApprovalStatus == "APPROVED")

    fun residentActionsAllowed(profile: ServerProfile): Boolean =
        profile.role == "RESIDENT" && profile.accountStatus == "ACTIVE"
}
