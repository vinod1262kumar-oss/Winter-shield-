import type {
  AssistanceStatus,
  AssignmentStatus,
  HelpRequestCategory,
  HelpRequestPriority,
  VerificationStatus,
} from '../../shared/schemas.ts';

export const CATEGORY_LABELS: Record<HelpRequestCategory, string> = {
  HEATING_SHELTER: 'Heating & Warm Shelter',
  MEDICAL_ASSISTANCE: 'Medical Assistance',
  FOOD_WATER: 'Food & Safe Water',
  POWER_OUTAGE: 'Power Outage Support',
  MOBILITY_TRANSPORT: 'Mobility & Transport',
  WELLBEING_CHECK: 'Wellbeing Check',
  OTHER: 'Other Winter Need',
};

export const PRIORITY_LABELS: Record<HelpRequestPriority, string> = {
  LOW: 'Low',
  MEDIUM: 'Medium',
  HIGH: 'High',
  CRITICAL: 'Critical',
};

export const VERIFICATION_LABELS: Record<VerificationStatus, string> = {
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under Review',
  CONFIRMED: 'Confirmed',
  UNABLE_TO_VERIFY: 'Unable to Verify',
};

export const ASSISTANCE_LABELS: Record<AssistanceStatus, string> = {
  NOT_ASSIGNED: 'Not Assigned',
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In Progress',
  RESOLVED: 'Resolved',
  UNABLE_TO_PROVIDE: 'Unable to Provide',
};

export const ASSIGNMENT_LABELS: Record<AssignmentStatus, string> = {
  PENDING: 'Pending Acceptance',
  ACCEPTED: 'Accepted',
  DECLINED: 'Declined',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

export function formatTimestamp(isoString: string | undefined | null): string {
  if (!isoString) {
    return '—';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getSemanticToneClass(status: string): string {
  switch (status) {
    case 'CONFIRMED':
    case 'RESOLVED':
    case 'COMPLETED':
    case 'ACCEPTED':
      return 'text-[#1B5E3A]';
    case 'CRITICAL':
    case 'HIGH':
    case 'UNABLE_TO_VERIFY':
    case 'UNABLE_TO_PROVIDE':
    case 'DECLINED':
    case 'CANCELLED':
      return 'text-[#991B1B]';
    case 'UNDER_REVIEW':
    case 'ASSIGNED':
    case 'IN_PROGRESS':
    case 'PENDING':
      return 'text-[#92400E]';
    default:
      return 'text-[#3C4E41]';
  }
}
