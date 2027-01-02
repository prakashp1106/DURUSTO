import React, { useEffect, useState } from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import {
  DATA_PURPOSE_REGISTRY,
  LAWYER_REVIEW_CHECKLIST,
  LEGAL_APPLICABILITY_MATRIX,
  PROCESSOR_VENDOR_INVENTORY,
  RETENTION_SCHEDULE,
} from '../data/complianceRegistry';
import { calculateDualIncidentDeadlines, evaluateErasureEligibility, formatIstTimestamp } from '../lib/privacyEngine';
import {
  adminUpdatePrivacyRequestFs,
  createIncidentRegisterFs,
  createRetentionRunFs,
  subscribeIncidentRegistersAdmin,
  subscribePrivacyRequests,
  subscribeRetentionRunsAdmin,
} from '../lib/firestoreService';
import { authorizedFetch } from '../lib/apiClient';
import { AdminDataNotice, statusTextColor } from './admin/AdminStateBanner';
import type {
  DataRetentionRunRecord,
  IncidentFramework,
  IncidentRegisterRecord,
  IncidentSeverity,
  PrivacyRequestRecord,
} from '../types';

type SubTab = 'posture' | 'purposes' | 'requests' | 'incidents' | 'legal';

interface SecurityPosturePayload {
  environment: string;
  authenticationAndIntegrity: Record<string, unknown>;
  abuseProtection: Record<string, unknown>;
  zeroCostGuardrails?: Record<string, unknown>;
  integrations: Record<string, unknown>;
  indiaComplianceReadiness: Record<string, unknown>;
}

function formatStatusLabel(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Configured' : 'Not configured';
  if (value === null || value === undefined || value === '') return 'Unavailable';
  if (typeof value === 'object') return Object.keys(value as Record<string, unknown>).length + ' fields';
  return String(value).replace(/_/g, ' ');
}

function PostureKvRows({ data }: { data: Record<string, unknown> | undefined }) {
  if (!data || Object.keys(data).length === 0) {
    return <p className="text-xs text-[var(--muted)]">No fields returned.</p>;
  }
  return (
    <dl className="divide-y divide-[var(--line)]">
      {Object.entries(data).map(([key, value]) => {
        const label = key
          .replace(/([a-z])([A-Z])/g, '$1 $2')
          .replace(/_/g, ' ')
          .replace(/^\w/, (c) => c.toUpperCase());
        const formatted = formatStatusLabel(value);
        return (
          <div key={key} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-xs">
            <dt className="text-[var(--muted)]">{label}</dt>
            <dd className={`font-mono-data text-[11px] font-medium ${statusTextColor(String(value ?? ''))}`}>
              {formatted}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export const AdminCompliancePanel: React.FC<{ directFirestoreEnabled?: boolean }> = ({
  directFirestoreEnabled: directFirestoreProp,
}) => {
  const { isSandboxMode, isAuthorizedAdmin, adminSessionMeta, firebaseUser, requests, complaints, repairCards } = useDurusto();
  const directFirestoreEnabled =
    typeof directFirestoreProp === 'boolean'
      ? directFirestoreProp
      : Boolean(adminSessionMeta?.directFirestoreAdminEnabled);
  const [subTab, setSubTab] = useState<SubTab>('posture');
  const [posture, setPosture] = useState<SecurityPosturePayload | null>(null);
  const [privacyQueue, setPrivacyQueue] = useState<PrivacyRequestRecord[]>([]);
  const [incidents, setIncidents] = useState<IncidentRegisterRecord[]>([]);
  const [retentionRuns, setRetentionRuns] = useState<DataRetentionRunRecord[]>([]);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');

  // Dual CERT-In / DPDP Incident form
  const [incTitle, setIncTitle] = useState('');
  const [incFramework, setIncFramework] = useState<IncidentFramework>('DUAL_TRACK');
  const [incSeverity, setIncSeverity] = useState<IncidentSeverity>('MEDIUM');
  const [incCategory, setIncCategory] = useState('Unauthorised access / credential event');
  const [incSummary, setIncSummary] = useState('');

  const [postureError, setPostureError] = useState('');
  const [sinkTestMsg, setSinkTestMsg] = useState('');

  useEffect(() => {
    if (isSandboxMode) {
      setPostureError('Admin security status endpoint requires a verified administrator Firebase ID token (not available in sandbox mode).');
      return;
    }
    let active = true;
    setPostureError('');
    authorizedFetch('/api/security/status')
      .then(async (r) => {
        if (!active) return;
        if (!r.ok) {
          setPosture(null);
          setPostureError(
            r.status === 401 || r.status === 403
              ? 'Access denied: /api/security/status requires a verified administrator Firebase ID token.'
              : `Could not load /api/security/status (HTTP ${r.status}).`
          );
          return;
        }
        const d = (await r.json()) as SecurityPosturePayload;
        if (active) setPosture(d);
      })
      .catch(() => {
        if (active) setPostureError('Network error fetching /api/security/status.');
      });
    return () => {
      active = false;
    };
  }, [isSandboxMode, firebaseUser?.uid]);

  const handleProbeLogSink = async () => {
    setSinkTestMsg('Sending probe event...');
    try {
      const res = await authorizedFetch('/api/security/log-sink-test', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; errorCode?: string; httpStatus?: number; note?: string };
      if (res.ok && data.ok) {
        setSinkTestMsg(`Probe delivered (HTTP ${data.httpStatus || 200}). Verify 180-day Indian-jurisdiction retention independently.`);
      } else {
        setSinkTestMsg(`Probe not delivered: ${data.errorCode || `HTTP_${res.status}`}`);
      }
    } catch {
      setSinkTestMsg('Network error sending log-sink probe.');
    }
  };

  useEffect(() => {
    // Fail-closed: only subscribe to claim-gated admin collections when Firebase custom claims are active.
    if (isSandboxMode || !isAuthorizedAdmin || !firebaseUser?.uid || !directFirestoreEnabled) return;
    const unsubReq = subscribePrivacyRequests('ADMIN', firebaseUser.uid, setPrivacyQueue);
    const unsubInc = subscribeIncidentRegistersAdmin(setIncidents);
    const unsubRet = subscribeRetentionRunsAdmin(setRetentionRuns);
    return () => {
      unsubReq();
      unsubInc();
      unsubRet();
    };
  }, [isSandboxMode, isAuthorizedAdmin, firebaseUser?.uid, directFirestoreEnabled]);

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    if (incTitle.trim().length < 3) return;
    const nowIso = new Date().toISOString();
    const certInRequired = incFramework === 'CERT_IN_CYBER' || incFramework === 'DUAL_TRACK';
    const dpdpBreachRequired = incFramework === 'DPDP_PERSONAL_DATA_BREACH' || incFramework === 'DUAL_TRACK';
    const deadlines = calculateDualIncidentDeadlines(nowIso, { certInRequired, dpdpBreachRequired });
    const record: IncidentRegisterRecord = {
      id: `inc_${Date.now().toString(36)}`,
      title: incTitle.trim(),
      framework: incFramework,
      severity: incSeverity,
      category: incCategory.trim(),
      status: 'OPEN',
      detectedAt: nowIso,
      certInRequired,
      certInDueAt: deadlines.certInDueAt || undefined,
      dpdpBreachRequired,
      dpdpInitialNoticeStatus: dpdpBreachRequired ? 'PENDING' : 'NOT_APPLICABLE',
      dpdpDetailedDueAt: deadlines.dpdpDetailedDueAt || undefined,
      containmentSummary: incSummary.trim() || 'Initial triage started; preserve forensic evidence.',
      evidencePreserved: true,
      createdBy: firebaseUser?.uid || 'sandbox_admin',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    if (isSandboxMode) {
      setIncidents((prev) => [record, ...prev]);
      setMsg('Incident recorded locally in sandbox mode (no external CERT-In/DPB filing sent).');
    } else if (!directFirestoreEnabled) {
      setMsg('Incident register writes require Firebase Auth custom claims (locked in Starter Tier mode).');
      return;
    } else {
      await createIncidentRegisterFs(record);
      setMsg(`Incident ${record.id} recorded in admin-only register. External regulatory filing must be completed by designated PoC.`);
    }
    setIncTitle('');
    setIncSummary('');
  };

  const handleDryRunRetention = async () => {
    const distinctUsers = Array.from(new Set(requests.map((r) => r.userId).filter(Boolean)));
    let eligible = 0;
    let held = 0;
    distinctUsers.forEach((uid) => {
      const check = evaluateErasureEligibility({ userId: uid, requests, complaints, repairCards });
      if (check.canHardDeleteProfile) eligible += 1;
      else held += 1;
    });
    const run: DataRetentionRunRecord = {
      id: `ret_${Date.now().toString(36)}`,
      runMode: 'DRY_RUN',
      scope: 'loaded-session-accounts',
      evaluatedCount: distinctUsers.length,
      eligibleForAnonymisation: eligible,
      heldForLegalException: held,
      summary: `Dry-run only (no records deleted): ${eligible} eligible, ${held} held for active booking/complaint/Repair Card retention.`,
      executedBy: firebaseUser?.uid || 'sandbox_admin',
      createdAt: new Date().toISOString(),
    };
    if (isSandboxMode || !directFirestoreEnabled) {
      setRetentionRuns((prev) => [run, ...prev]);
      setMsg(`${run.summary}${!directFirestoreEnabled && !isSandboxMode ? ' (Local session only; claim-gated persistence locked.)' : ''}`);
      return;
    }
    await createRetentionRunFs(run);
    setMsg(run.summary);
  };

  return (
    <section className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Compliance, privacy &amp; security governance</h1>
        <p className="mt-1 text-xs text-[var(--muted)]">
          Internal engineering governance panel. Status flags are operational readiness indicators — NOT government certification or legal sign-off.
        </p>
      </div>

      <div className="flex flex-wrap gap-4 border-b border-[var(--line)] pb-2 text-xs font-semibold">
        {([
          { id: 'posture', label: 'Security Posture' },
          { id: 'purposes', label: 'Purposes & Retention' },
          { id: 'requests', label: `Privacy Queue (${privacyQueue.length})` },
          { id: 'incidents', label: `Incident Register (${incidents.length})` },
          { id: 'legal', label: 'Vendors & India Laws' },
        ] as const).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`pb-2 border-b-2 cursor-pointer ${
              subTab === t.id
                ? 'border-[var(--brand)] text-[var(--brand)]'
                : 'border-transparent text-[var(--muted)] hover:text-[var(--ink)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {msg && <p className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 py-2.5 text-xs text-[var(--brand)]">{msg}</p>}

      {subTab === 'posture' && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-3 text-xs">
            <h2 className="font-display flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
              <ShieldCheck className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
              <span>Live server security posture</span>
            </h2>
            {posture ? (
              <div className="space-y-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] mb-1">Authentication &amp; integrity</p>
                  <PostureKvRows data={posture.authenticationAndIntegrity} />
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] mb-1">Abuse protection &amp; limits</p>
                  <PostureKvRows data={posture.abuseProtection} />
                </div>
                {posture.zeroCostGuardrails && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] mb-1">Cost guardrails</p>
                    <PostureKvRows data={posture.zeroCostGuardrails} />
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[var(--muted)]">{postureError || 'Could not fetch /api/security/status.'}</p>
            )}
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-3 text-xs">
            <h2 className="font-display flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
              <ShieldAlert className="h-4 w-4 text-[var(--amber)]" aria-hidden="true" />
              <span>India readiness &amp; open blockers</span>
            </h2>
            {posture ? (
              <PostureKvRows data={posture.indiaComplianceReadiness} />
            ) : (
              <p className="text-[var(--muted)]">Sign in as a verified administrator to inspect live readiness flags.</p>
            )}
            {posture && (
              <div className="pt-2 border-t border-[var(--line)]">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] mb-1">Integrations</p>
                <PostureKvRows data={posture.integrations} />
              </div>
            )}
            {!isSandboxMode && isAuthorizedAdmin && (
              <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[var(--line)]">
                <button
                  type="button"
                  onClick={handleProbeLogSink}
                  className="min-h-[34px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
                >
                  Test CERT-In log sink delivery
                </button>
                {sinkTestMsg && <span className="text-[11px] text-[var(--muted)]">{sinkTestMsg}</span>}
              </div>
            )}
          </div>
          {posture && (
            <div className="md:col-span-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-5 py-3 text-xs">
              <details>
                <summary className="cursor-pointer font-semibold text-[var(--ink)]">
                  Authorized technical diagnostics (raw JSON)
                </summary>
                <pre className="mt-3 overflow-x-auto rounded-lg border border-[var(--line)] bg-[var(--bg)] p-3 font-mono-data text-[11px] text-[var(--ink)]">
                  {JSON.stringify(
                    {
                      environment: posture.environment,
                      auth: posture.authenticationAndIntegrity,
                      abuseProtection: posture.abuseProtection,
                      ...(posture.zeroCostGuardrails ? { zeroCostGuardrails: posture.zeroCostGuardrails } : {}),
                      integrations: posture.integrations,
                      indiaComplianceReadiness: posture.indiaComplianceReadiness,
                    },
                    null,
                    2
                  )}
                </pre>
              </details>
            </div>
          )}
          <div className="md:col-span-2 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-3 text-xs">
            <h2 className="font-display text-sm font-bold text-[var(--ink)]">
              Control verification matrix (distinguishes implemented vs live-verified)
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--line)] text-[var(--muted)]">
                  <tr>
                    <th className="px-3 py-2">Control</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  <tr>
                    <td className="px-3 py-2 font-medium text-[var(--ink)]">Firebase ID Token Verification</td>
                    <td className="px-3 py-2 font-mono-data text-[11px]">{String(posture?.authenticationAndIntegrity?.firebaseAdminIdTokenVerification || 'ADMIN_TOKEN_REQUIRED_TO_VIEW')}</td>
                    <td className="px-3 py-2 text-[var(--muted)]">IAM-free JWT + aud/iss check active; revocation check requires project IAM.</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-medium text-[var(--ink)]">AI Consent Enforcement</td>
                    <td className="px-3 py-2 font-mono-data text-[11px]">{String(posture?.authenticationAndIntegrity?.aiConsentEnforcement || 'SERVER_AUTHORITATIVE_OPT_IN_FAIL_CLOSED')}</td>
                    <td className="px-3 py-2 text-[var(--muted)]">Deny-by-default; client X-Consent-AI header completely ignored. Fails closed (503) without Firestore IAM.</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-medium text-[var(--ink)]">OTP Issuance &amp; Verification</td>
                    <td className="px-3 py-2 font-mono-data text-[11px]">{String(posture?.integrations?.otpDelivery || 'DISABLED_NO_SMS_PROVIDER')}</td>
                    <td className="px-3 py-2 text-[var(--muted)]">Client expected OTP removed; production fails closed (503) until TRAI DLT SMS provider is configured.</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-medium text-[var(--ink)]">Account &amp; Eligibility Authority</td>
                    <td className="px-3 py-2 font-mono-data text-[11px]">IMPLEMENTED_FAIL_CLOSED_IAM_PENDING</td>
                    <td className="px-3 py-2 text-[var(--muted)]">Enforces suspension/deactivation/eligibility &amp; booking ownership via Admin Firestore; returns 503 without IAM.</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-medium text-[var(--ink)]">Firebase App Check</td>
                    <td className="px-3 py-2 font-mono-data text-[11px]">{String(posture?.authenticationAndIntegrity?.firebaseAppCheck || 'ADMIN_TOKEN_REQUIRED_TO_VIEW')}</td>
                    <td className="px-3 py-2 text-[var(--muted)]">Do not enforce until real reCAPTCHA v3 token verifies live.</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-medium text-[var(--ink)]">Rate Limiting Store &amp; Order</td>
                    <td className="px-3 py-2 font-mono-data text-[11px]">{String(posture?.abuseProtection?.rateLimitingMode || 'ADMIN_TOKEN_REQUIRED_TO_VIEW')}</td>
                    <td className="px-3 py-2 text-[var(--muted)]">Pre-parse IP limiter runs BEFORE JSON parsing; attach REDIS_URL before scaling beyond 1 instance.</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-medium text-[var(--ink)]">Firestore Rules Target</td>
                    <td className="px-3 py-2 font-mono-data text-[11px]">EMULATOR_VERIFIED_DEPLOYMENT_REQUIRED</td>
                    <td className="px-3 py-2 text-[var(--muted)]">Named DB: ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9 (deploy manually).</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-medium text-[var(--ink)]">CERT-In 180-Day Log Sink</td>
                    <td className="px-3 py-2 font-mono-data text-[11px]">{posture?.indiaComplianceReadiness ? 'NOT_LIVE_VERIFIED' : 'ADMIN_TOKEN_REQUIRED_TO_VIEW'}</td>
                    <td className="px-3 py-2 text-[var(--muted)]">Render stdout alone does NOT satisfy 180-day Indian-jurisdiction retention.</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-medium text-[var(--ink)]">Backup &amp; Restore Drill</td>
                    <td className="px-3 py-2 font-mono-data text-[11px]">NOT_VERIFIED (BLOCKED)</td>
                    <td className="px-3 py-2 text-[var(--muted)]">Hardened script at scripts/backup-firestore.sh (blocks accidental prod restore); requires Blaze + restore drill.</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-medium text-[var(--ink)]">Grievance Officer &amp; CERT-In PoC</td>
                    <td className="px-3 py-2 font-mono-data text-[11px]">
                      {posture
                        ? `${Boolean(posture.indiaComplianceReadiness.grievanceOfficerConfigured) ? 'GO_SET' : 'GO_MISSING'} / ${Boolean(posture.indiaComplianceReadiness.certInPocConfigured) ? 'POC_SET' : 'POC_MISSING'}`
                        : 'ADMIN_TOKEN_REQUIRED_TO_VIEW'}
                    </td>
                    <td className="px-3 py-2 text-[var(--muted)]">Set GRIEVANCE_OFFICER_* and CERTIN_POC_EMAIL before public launch.</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-medium text-[var(--ink)]">Media Storage (Cloudinary)</td>
                    <td className="px-3 py-2 font-mono-data text-[11px]">{String(posture?.integrations?.cloudinaryMode || 'UNCONFIGURED_LOCAL_DEV_PREVIEW_ONLY')}</td>
                    <td className="px-3 py-2 text-[var(--muted)]">Direct browser upload, short-lived signed delivery URL, and authorized deletion endpoints wired (SHA-256 authenticated); live credentials &amp; end-to-end verification pending.</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subTab === 'purposes' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-base font-bold text-[var(--ink)]">Data-purpose registry &amp; retention schedule</h2>
            <button
              type="button"
              onClick={handleDryRunRetention}
              className="min-h-[38px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
            >
              Run retention dry-run check
            </button>
          </div>
          <div className="overflow-x-auto rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--line)] text-[var(--muted)]">
                <tr>
                  <th className="px-4 py-3">Purpose</th>
                  <th className="px-4 py-3">Consent</th>
                  <th className="px-4 py-3">Retention</th>
                  <th className="px-4 py-3">Cross-Border</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {DATA_PURPOSE_REGISTRY.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 font-medium text-[var(--ink)]">{p.title}</td>
                    <td className="px-4 py-3">{p.consentRequired ? 'Required' : 'Operational'}</td>
                    <td className="px-4 py-3 text-[var(--muted)]">{p.retentionLabel}</td>
                    <td className="px-4 py-3">{p.crossBorderTransfer ? 'Yes' : 'No'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="overflow-x-auto rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--line)] text-[var(--muted)]">
                <tr>
                  <th className="px-4 py-3">Data Category</th>
                  <th className="px-4 py-3">Collection</th>
                  <th className="px-4 py-3">Post-Closure Retention</th>
                  <th className="px-4 py-3">Legal Exception</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {RETENTION_SCHEDULE.map((r) => (
                  <tr key={r.dataCategory}>
                    <td className="px-4 py-3 font-medium text-[var(--ink)]">{r.dataCategory}</td>
                    <td className="font-mono-data px-4 py-3 text-[11px]">{r.collectionPath}</td>
                    <td className="px-4 py-3">{r.postClosureRetention}</td>
                    <td className="px-4 py-3 text-[var(--muted)]">{r.legalException}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {retentionRuns.length > 0 && (
            <div className="space-y-2 text-xs">
              <h3 className="font-semibold text-[var(--ink)]">Dry-run evidence log</h3>
              {retentionRuns.map((run) => (
                <p key={run.id} className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 py-2.5 text-[var(--muted)]">
                  <strong className="font-mono-data text-[var(--ink)]">{run.id}</strong> · {run.summary}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'requests' && (
        <div className="space-y-3">
          <h2 className="font-display text-base font-bold text-[var(--ink)]">Data Principal rights &amp; grievance queue</h2>
          {!directFirestoreEnabled && !isSandboxMode ? (
            <AdminDataNotice
              state="DATABASE_UNAVAILABLE"
              title="Privacy queue locked (claims required)"
              message="Direct Firestore reads of privacyRequests are protected by claim-based security rules. Enable Firebase Auth custom claims (Blaze/IAM) to triage this queue live."
            />
          ) : privacyQueue.length === 0 ? (
            <AdminDataNotice state="EMPTY" title="No privacy requests queued" message="Zero data-principal access, erasure, or grievance tickets are waiting for review." />
          ) : (
            privacyQueue.map((item) => (
              <article key={item.id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 text-xs space-y-2">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-mono-data font-semibold text-[var(--ink)]">
                    {item.id} · {item.requestType} · {item.userRole}
                  </span>
                  <span className="font-semibold text-[var(--brand)]">{item.status}</span>
                </div>
                <p className="text-sm font-medium text-[var(--ink)]">{item.subject}</p>
                <p className="text-[var(--muted)]">{item.details}</p>
                <p className="font-mono-data text-[11px] text-[var(--muted)]">
                  Ack due: {formatIstTimestamp(item.acknowledgementDueAt)} · Resolution due: {formatIstTimestamp(item.resolutionDueAt)}
                </p>
                {!isSandboxMode && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <input
                      value={noteDrafts[item.id] || ''}
                      onChange={(e) => setNoteDrafts((p) => ({ ...p, [item.id]: e.target.value }))}
                      placeholder="Official response / legal hold reason"
                      className="min-h-[34px] flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => adminUpdatePrivacyRequestFs(item.id, 'ACKNOWLEDGED', noteDrafts[item.id] || 'Acknowledged within 48h SLA.')}
                      className="min-h-[34px] rounded-lg border border-[var(--line)] px-3 text-xs cursor-pointer"
                    >
                      Acknowledge
                    </button>
                    <button
                      type="button"
                      onClick={() => adminUpdatePrivacyRequestFs(item.id, 'HOLD_LEGAL_RETENTION', noteDrafts[item.id] || 'Retained under active dispute/tax hold.')}
                      className="min-h-[34px] rounded-lg border border-[var(--amber)] px-3 text-xs text-[var(--amber-ink)] cursor-pointer"
                    >
                      Legal Hold
                    </button>
                    <button
                      type="button"
                      onClick={() => adminUpdatePrivacyRequestFs(item.id, 'COMPLETED', noteDrafts[item.id] || 'Completed.')}
                      className="min-h-[34px] rounded-lg bg-[var(--brand)] px-3 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
                    >
                      Complete
                    </button>
                  </div>
                )}
              </article>
            ))
          )}
        </div>
      )}

      {subTab === 'incidents' && (
        <div className="space-y-5">
          <form onSubmit={handleCreateIncident} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-3 text-xs">
            <h2 className="font-display text-sm font-bold text-[var(--ink)]">
              Log cyber incident / personal data breach (separate statutory clocks)
            </h2>
            <p className="text-[var(--muted)]">
              CERT-In: <strong>6 hours from noticing</strong> (2022 Directions, active). DPDP Rule 7: <strong>Initial without delay + 72 hours detailed</strong> (commences 13 May 2027).
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <input
                value={incTitle}
                onChange={(e) => setIncTitle(e.target.value)}
                placeholder="Incident title"
                className="min-h-[38px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 sm:col-span-2"
              />
              <select
                value={incSeverity}
                onChange={(e) => setIncSeverity(e.target.value as IncidentSeverity)}
                aria-label="Severity"
                className="min-h-[38px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3"
              >
                <option value="LOW">LOW</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <select
                value={incFramework}
                onChange={(e) => setIncFramework(e.target.value as IncidentFramework)}
                aria-label="Reporting framework"
                className="min-h-[38px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3"
              >
                <option value="DUAL_TRACK">Dual Track (CERT-In 6h + DPDP 72h)</option>
                <option value="CERT_IN_CYBER">CERT-In Only (6h)</option>
                <option value="DPDP_PERSONAL_DATA_BREACH">DPDP Breach Only (Initial + 72h)</option>
              </select>
              <input
                value={incCategory}
                onChange={(e) => setIncCategory(e.target.value)}
                placeholder="Category"
                className="min-h-[38px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3"
              />
            </div>
            <textarea
              value={incSummary}
              onChange={(e) => setIncSummary(e.target.value)}
              rows={2}
              placeholder="Containment & evidence preservation summary (never paste leaked PII or secrets here)"
              className="w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] p-2.5"
            />
            <button
              type="submit"
              disabled={!isSandboxMode && !directFirestoreEnabled}
              title={!isSandboxMode && !directFirestoreEnabled ? 'Requires Firebase Auth custom claims to write to Firestore' : undefined}
              className="min-h-[38px] rounded-xl bg-[var(--ink)] px-4 font-semibold text-[var(--surface)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {!isSandboxMode && !directFirestoreEnabled ? 'Locked (claims required)' : 'Record incident & compute deadlines'}
            </button>
          </form>
          {!isSandboxMode && !directFirestoreEnabled && (
            <AdminDataNotice
              state="DATABASE_UNAVAILABLE"
              title="Incident register locked (claims required)"
              message="Persisted incidentRecords require claim-verified admin Firestore access. No client-side writes are attempted in Starter Tier UID-allowlist mode."
            />
          )}

          <div className="space-y-3">
            {incidents.map((inc) => (
              <article key={inc.id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 text-xs space-y-1.5">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-mono-data font-semibold text-[var(--ink)]">{inc.id} · {inc.severity} · {inc.framework}</span>
                  <span className="font-semibold text-[var(--brand)]">{inc.status}</span>
                </div>
                <p className="text-sm font-medium text-[var(--ink)]">{inc.title}</p>
                <p className="text-[var(--muted)]">{inc.containmentSummary}</p>
                <div className="grid gap-2 border-t border-[var(--line)] pt-2 sm:grid-cols-2 font-mono-data text-[11px]">
                  <p>CERT-In (6h): {inc.certInDueAt ? formatIstTimestamp(inc.certInDueAt) : 'Not applicable'}</p>
                  <p>DPDP Rule 7 (72h): {inc.dpdpDetailedDueAt ? formatIstTimestamp(inc.dpdpDetailedDueAt) : 'Not applicable'}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {subTab === 'legal' && (
        <div className="space-y-6">
          <div className="space-y-3">
            <h2 className="font-display text-base font-bold text-[var(--ink)]">India regulatory applicability matrix</h2>
            <div className="space-y-2.5">
              {LEGAL_APPLICABILITY_MATRIX.map((law) => (
                <article key={law.id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 text-xs space-y-1">
                  <div className="flex flex-wrap justify-between gap-2">
                    <h3 className="font-semibold text-[var(--ink)]">{law.law}</h3>
                    <span className="font-mono-data text-[11px] font-semibold text-[var(--brand)]">{law.status}</span>
                  </div>
                  <p className="text-[var(--muted)]">{law.citationAndCommencement}</p>
                  <p className="text-[var(--ink)]">Action: {law.ownerAction}</p>
                </article>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <h2 className="font-display text-base font-bold text-[var(--ink)]">Third-party processor &amp; vendor inventory</h2>
            <div className="overflow-x-auto rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--line)] text-[var(--muted)]">
                  <tr>
                    <th className="px-4 py-3">Vendor</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Region / Cross-Border</th>
                    <th className="px-4 py-3">DPA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {PROCESSOR_VENDOR_INVENTORY.map((v) => (
                    <tr key={v.id}>
                      <td className="px-4 py-3 font-medium text-[var(--ink)]">{v.vendor}</td>
                      <td className="px-4 py-3 font-mono-data text-[11px]">{v.integrationStatus}</td>
                      <td className="px-4 py-3 text-[var(--muted)]">{v.hostingRegion}</td>
                      <td className="px-4 py-3 text-[11px]">{v.dpaStatus}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-2 text-xs">
            <h2 className="font-display text-sm font-bold text-[var(--ink)]">Indian lawyer / CA review checklist</h2>
            <ul className="list-disc pl-5 space-y-1 text-[var(--muted)]">
              {LAWYER_REVIEW_CHECKLIST.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
};
