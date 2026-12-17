import { useEffect, useState } from 'react';
import { Cookie, Settings2, ShieldCheck, X } from 'lucide-react';
import type { CookieConsentPreferences } from '../services/cookieConsent.ts';

interface CookieConsentBannerProps {
  consent: CookieConsentPreferences | null;
  manageOpen: boolean;
  onOpenManage: () => void;
  onCloseManage: () => void;
  onAcceptAll: () => void;
  onRejectNonEssential: () => void;
  onSaveCustom: (prefs: {
    rememberProfile: boolean;
    rememberRoleSelection: boolean;
    rememberWorkspaceFilters: boolean;
  }) => void;
}

export function CookieConsentBanner({
  consent,
  manageOpen,
  onOpenManage,
  onCloseManage,
  onAcceptAll,
  onRejectNonEssential,
  onSaveCustom,
}: CookieConsentBannerProps) {
  const [rememberProfile, setRememberProfile] = useState(consent?.rememberProfile ?? true);
  const [rememberRoleSelection, setRememberRoleSelection] = useState(
    consent?.rememberRoleSelection ?? true,
  );
  const [rememberWorkspaceFilters, setRememberWorkspaceFilters] = useState(
    consent?.rememberWorkspaceFilters ?? true,
  );

  useEffect(() => {
    if (manageOpen) {
      setRememberProfile(consent?.rememberProfile ?? true);
      setRememberRoleSelection(consent?.rememberRoleSelection ?? true);
      setRememberWorkspaceFilters(consent?.rememberWorkspaceFilters ?? true);
    }
  }, [manageOpen, consent]);

  return (
    <>
      {consent === null && !manageOpen ? (
        <aside
          aria-label="Cookie preferences notice"
          className="fixed inset-x-0 bottom-3 z-40 px-4 sm:bottom-5 sm:px-6"
        >
          <div className="ws-surface mx-auto max-w-4xl rounded-2xl p-4 sm:p-5">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="flex items-start gap-3">
                <Cookie className="mt-0.5 h-5 w-5 shrink-0 text-[#24402E]" aria-hidden="true" />
                <div className="space-y-1 text-sm">
                  <p className="font-semibold text-[#17241B]">
                    Cookies &amp; Remembered Profile Details
                  </p>
                  <p className="leading-relaxed text-[#4C5B50]">
                    WinterShield uses essential cookies for sign-in security, and optional cookies to
                    remember your chosen role (Resident, Volunteer, or Organisation) and contact
                    details between visits. No tracking or advertising cookies are used.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={onOpenManage}
                  className="ws-glass-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium text-[#17241B] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Settings2 className="h-3.5 w-3.5 text-[#24402E]" aria-hidden="true" />
                  <span>Manage</span>
                </button>
                <button
                  type="button"
                  onClick={onRejectNonEssential}
                  className="ws-glass-btn inline-flex min-h-[44px] items-center rounded-xl px-4 py-2 text-xs font-medium text-[#17241B] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Reject Optional
                </button>
                <button
                  type="button"
                  onClick={onAcceptAll}
                  className="inline-flex min-h-[44px] items-center rounded-xl bg-[#24402E] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer hover:bg-[#1B3123]"
                >
                  Accept All
                </button>
              </div>
            </div>
          </div>
        </aside>
      ) : null}

      {manageOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cookie-manage-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#17241B]/45 p-4 backdrop-blur-xs"
        >
          <div className="ws-surface w-full max-w-xl rounded-2xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#24402E]" aria-hidden="true" />
                <div>
                  <h2 id="cookie-manage-title" className="text-lg font-semibold text-[#17241B]">
                    Manage Cookie Preferences
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[#4C5B50]">
                    Choose which cookies WinterShield may store in your browser. Rejecting optional
                    cookies immediately deletes remembered personal details.
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close cookie preferences"
                onClick={onCloseManage}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[#4C5B50] hover:bg-[#EEF1EC] hover:text-[#17241B] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-3 border-t border-[#17241B]/10 pt-4 text-sm">
              <div className="flex items-start justify-between gap-4 rounded-xl bg-[#F8F9F6] p-3.5">
                <div>
                  <p className="font-medium text-[#17241B]">Essential Security &amp; Consent</p>
                  <p className="mt-0.5 text-xs text-[#4C5B50]">
                    Required for Google Sign-In PKCE flow and storing your cookie consent choice (
                    <code className="font-mono">ws_cookie_consent</code>).
                  </p>
                </div>
                <span className="text-xs font-semibold text-[#1B5E3A] whitespace-nowrap shrink-0">
                  Always Active
                </span>
              </div>

              <label className="flex items-start justify-between gap-4 rounded-xl border border-[#17241B]/10 p-3.5 cursor-pointer">
                <div>
                  <p className="font-medium text-[#17241B]">Remember Profile &amp; Contact Data</p>
                  <p className="mt-0.5 text-xs text-[#4C5B50]">
                    Saves your display name, approximate area, and safe contact hint in{' '}
                    <code className="font-mono">ws_user_prefs</code> so forms prefill on return.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={rememberProfile}
                  onChange={(e) => setRememberProfile(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#24402E]"
                />
              </label>

              <label className="flex items-start justify-between gap-4 rounded-xl border border-[#17241B]/10 p-3.5 cursor-pointer">
                <div>
                  <p className="font-medium text-[#17241B]">Remember Selected Role</p>
                  <p className="mt-0.5 text-xs text-[#4C5B50]">
                    Remembers whether you identify as a Resident, Volunteer, or Organisation.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={rememberRoleSelection}
                  onChange={(e) => setRememberRoleSelection(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#24402E]"
                />
              </label>

              <label className="flex items-start justify-between gap-4 rounded-xl border border-[#17241B]/10 p-3.5 cursor-pointer">
                <div>
                  <p className="font-medium text-[#17241B]">Remember Workspace Preferences</p>
                  <p className="mt-0.5 text-xs text-[#4C5B50]">
                    Remembers view filter selections inside your workspace.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={rememberWorkspaceFilters}
                  onChange={(e) => setRememberWorkspaceFilters(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#24402E]"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#17241B]/10 pt-4">
              <button
                type="button"
                onClick={() => {
                  onRejectNonEssential();
                  onCloseManage();
                }}
                className="ws-glass-btn inline-flex min-h-[44px] items-center rounded-xl px-4 py-2 text-xs font-medium text-[#17241B] cursor-pointer"
              >
                Reject Optional
              </button>
              <button
                type="button"
                onClick={() => {
                  onSaveCustom({
                    rememberProfile,
                    rememberRoleSelection,
                    rememberWorkspaceFilters,
                  });
                  onCloseManage();
                }}
                className="ws-glass-btn inline-flex min-h-[44px] items-center rounded-xl px-4 py-2 text-xs font-medium text-[#24402E] cursor-pointer"
              >
                Save Preferences
              </button>
              <button
                type="button"
                onClick={() => {
                  onAcceptAll();
                  onCloseManage();
                }}
                className="inline-flex min-h-[44px] items-center rounded-xl bg-[#24402E] px-4 py-2 text-xs font-medium text-white cursor-pointer hover:bg-[#1B3123]"
              >
                Accept All
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
