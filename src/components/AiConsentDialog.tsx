import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, ShieldCheck, Sparkles } from 'lucide-react';
import { Dialog, Button } from './ui';
import { useDurusto } from '../context/DurustoContext';

export interface AiConsentDialogProps {
  open: boolean;
  onClose: () => void;
  onEnabled: () => void;
}

/**
 * Plain-language opt-in dialog for optional automated problem classification.
 * - Never auto-submits user text or attachments after granting permission.
 * - Never hides external processing or reports success before persistence completes.
 */
export const AiConsentDialog: React.FC<AiConsentDialogProps> = ({
  open,
  onClose,
  onEnabled,
}) => {
  const { grantOrWithdrawConsent, openPolicyViewer, isSandboxMode } = useDurusto();
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleEnable = async () => {
    setErrorMsg(null);
    setSaving(true);
    try {
      const res = await grantOrWithdrawConsent(
        'AI_PROBLEM_CLASSIFICATION',
        true,
        'BOOKING_PROMPT'
      );
      if (!res.ok) {
        setErrorMsg(res.error || 'Could not save your permission right now. Please try again.');
        return;
      }
      onEnabled();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!saving) {
          setErrorMsg(null);
          onClose();
        }
      }}
      title="Optional AI Problem Assistance"
      description="Choose whether DURUSTO may analyze your description to suggest the right service category."
      maxWidthClass="max-w-lg"
      closeLabel="Close automated assistance choice"
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4 text-xs leading-relaxed text-[var(--ink)]">
          <p className="flex items-center gap-2 font-bold">
            <Sparkles className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
            <span>What happens if you enable this</span>
          </p>
          <ul className="mt-2 list-disc space-y-1.5 pl-5">
            <li>Your problem description, clarifying answers, and any optional attached photo are sent securely through our server to Google Gemini to suggest a service category and follow-up questions.</li>
            <li>Common contact details (such as phone numbers, emails, and ID patterns) are reduced before processing.</li>
            <li>This feature is completely optional. Enabling it does <strong>not</strong> automatically send what you already typed — you decide when to click retry.</li>
            <li>You can turn this off at any time in <strong>Privacy &amp; Rights</strong>, and your choice stops future automated requests.</li>
          </ul>
        </div>

        <div className="flex items-start gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3 text-xs text-[var(--muted)]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
          <p className="leading-relaxed">
            {isSandboxMode
              ? 'Demo session: this preference is saved separately in your browser for exploration only.'
              : 'Live account: your choice is recorded in our cloud database and checked by the server before every automated analysis request.'}
          </p>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="leading-relaxed">{errorMsg}</p>
          </div>
        )}

        <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={() => openPolicyViewer('privacy')}
            className="inline-flex min-h-[40px] items-center text-xs font-semibold text-[var(--brand)] hover:underline cursor-pointer"
          >
            Review Privacy Policy
          </button>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              variant="secondary"
              size="sm"
              disabled={saving}
              onClick={() => {
                setErrorMsg(null);
                onClose();
              }}
            >
              Continue Without AI
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={saving}
              onClick={handleEnable}
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Enable AI Classification</span>
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
};
