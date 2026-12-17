import { useEffect, useState } from 'react';
import { Cookie, Settings2, ShieldCheck, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { CookieConsentPreferences } from '../services/cookieConsent.ts';
import { APPLE_EASE } from './MotionPrimitives.tsx';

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
      <AnimatePresence>
        {consent === null && !manageOpen ? (
          <motion.aside
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 14 }}
            transition={{ duration: 0.24, ease: APPLE_EASE }}
            aria-label="Cookie preferences notice"
            className="fixed inset-x-0 bottom-20 z-40 px-4 sm:px-6 lg:bottom-5"
          >
            <div className="ws-glass-card mx-auto max-w-4xl rounded-[22px] p-4 sm:p-5">
              <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div className="flex items-start gap-3">
                  <Cookie className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5E4A]" aria-hidden="true" />
                  <div className="space-y-1 text-sm">
                    <p className="font-semibold text-[#132A23]">
                      Cookies &amp; Remembered Profile Details
                    </p>
                    <p className="leading-relaxed text-[#435C56]">
                      WinterShield uses essential cookies for sign-in security, and optional cookies
                      to remember your chosen role (Resident, Volunteer, or Organisation) and
                      contact details between visits. No tracking or advertising cookies are used.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={onOpenManage}
                    className="ws-glass-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium text-[#132A23] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Settings2 className="h-3.5 w-3.5 text-[#0D5E4A]" aria-hidden="true" />
                    <span>Manage</span>
                  </button>
                  <button
                    type="button"
                    onClick={onRejectNonEssential}
                    className="ws-glass-btn inline-flex min-h-[44px] items-center rounded-full px-4 py-2 text-xs font-medium text-[#132A23] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Reject Optional
                  </button>
                  <button
                    type="button"
                    onClick={onAcceptAll}
                    className="ws-cta-emerald inline-flex min-h-[44px] items-center rounded-full px-5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Accept All
                  </button>
                </div>
              </div>
            </div>
          </motion.aside>
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {manageOpen ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="cookie-manage-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A362F]/55 p-4 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.22, ease: APPLE_EASE }}
              className="ws-glass-card w-full max-w-xl rounded-[24px] p-6 space-y-5"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5E4A]" aria-hidden="true" />
                  <div>
                    <h2 id="cookie-manage-title" className="text-lg font-semibold text-[#132A23]">
                      Manage Cookie Preferences
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-[#435C56]">
                      Choose which cookies WinterShield may store in your browser. Rejecting optional
                      cookies immediately deletes remembered personal details.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close cookie preferences"
                  onClick={onCloseManage}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[#435C56] hover:bg-white/70 hover:text-[#132A23] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="space-y-3 border-t border-[#132A23]/10 pt-4 text-sm">
                <div className="ws-glass-info flex items-start justify-between gap-4 rounded-2xl p-3.5">
                  <div>
                    <p className="font-medium text-[#132A23]">Essential Security &amp; Consent</p>
                    <p className="mt-0.5 text-xs text-[#36554E]">
                      Required for Google Sign-In PKCE flow and storing your cookie consent choice (
                      <code className="font-mono">ws_cookie_consent</code>).
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-[#0F5132] whitespace-nowrap shrink-0">
                    Always Active
                  </span>
                </div>

                <label className="ws-input-glass flex items-start justify-between gap-4 rounded-2xl p-3.5 cursor-pointer">
                  <div>
                    <p className="font-medium text-[#132A23]">Remember Profile &amp; Contact Data</p>
                    <p className="mt-0.5 text-xs text-[#435C56]">
                      Saves your display name, approximate area, and safe contact hint in{' '}
                      <code className="font-mono">ws_user_prefs</code> so forms prefill on return.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={rememberProfile}
                    onChange={(e) => setRememberProfile(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-[#0D5E4A]"
                  />
                </label>

                <label className="ws-input-glass flex items-start justify-between gap-4 rounded-2xl p-3.5 cursor-pointer">
                  <div>
                    <p className="font-medium text-[#132A23]">Remember Selected Role</p>
                    <p className="mt-0.5 text-xs text-[#435C56]">
                      Remembers whether you identify as a Resident, Volunteer, or Organisation.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={rememberRoleSelection}
                    onChange={(e) => setRememberRoleSelection(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-[#0D5E4A]"
                  />
                </label>

                <label className="ws-input-glass flex items-start justify-between gap-4 rounded-2xl p-3.5 cursor-pointer">
                  <div>
                    <p className="font-medium text-[#132A23]">Remember Workspace Preferences</p>
                    <p className="mt-0.5 text-xs text-[#435C56]">
                      Remembers view filter selections inside your workspace.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={rememberWorkspaceFilters}
                    onChange={(e) => setRememberWorkspaceFilters(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-[#0D5E4A]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#132A23]/10 pt-4">
                <button
                  type="button"
                  onClick={() => {
                    onRejectNonEssential();
                    onCloseManage();
                  }}
                  className="ws-glass-btn inline-flex min-h-[44px] items-center rounded-full px-4 py-2 text-xs font-medium text-[#132A23] cursor-pointer"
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
                  className="ws-glass-btn inline-flex min-h-[44px] items-center rounded-full px-4 py-2 text-xs font-semibold text-[#0D5E4A] cursor-pointer"
                >
                  Save Preferences
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onAcceptAll();
                    onCloseManage();
                  }}
                  className="ws-cta-emerald inline-flex min-h-[44px] items-center rounded-full px-5 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  Accept All
                </button>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  );
}
