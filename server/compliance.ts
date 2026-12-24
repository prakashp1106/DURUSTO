/**
 * Public Privacy Notice Metadata & Dual CERT-In / DPDP Deadline Calculator Router.
 * Strictly exposes only non-secret regulatory metadata and pure calculations.
 */
import express from 'express';
import { z } from 'zod';
import {
  DATA_PURPOSE_REGISTRY,
  GRIEVANCE_DISCLOSURE,
  isDarkPatternFreeSelfCheck,
  PLATFORM_AGE_POLICY,
  PRIVACY_NOTICE_VERSION,
} from '../src/data/complianceRegistry';
import { calculateDualIncidentDeadlines } from '../src/lib/privacyEngine';
import { requireAdmin, verifyAppCheck, verifyFirebaseIdToken } from './auth';

const DualDeadlineSchema = z.object({
  detectedAt: z.string().datetime({ offset: true }),
  certInRequired: z.boolean(),
  dpdpBreachRequired: z.boolean(),
});

export function createComplianceRouter() {
  const router = express.Router();

  router.get('/notice', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    const officerName = process.env.GRIEVANCE_OFFICER_NAME || '';
    const officerEmail = process.env.GRIEVANCE_OFFICER_EMAIL || '';

    res.json({
      noticeVersion: PRIVACY_NOTICE_VERSION,
      agePolicy: PLATFORM_AGE_POLICY,
      grievanceOfficer: {
        configured: Boolean(officerName && officerEmail),
        name: officerName || 'Not yet designated — configure GRIEVANCE_OFFICER_NAME',
        email: officerEmail || 'Not yet designated — configure GRIEVANCE_OFFICER_EMAIL',
        acknowledgementSlaHours: GRIEVANCE_DISCLOSURE.acknowledgementSlaHours,
        resolutionSlaDays: GRIEVANCE_DISCLOSURE.resolutionSlaDays,
      },
      purposes: DATA_PURPOSE_REGISTRY.map((p) => ({
        id: p.id,
        title: p.title,
        consentRequired: p.consentRequired,
        isMandatoryForCoreService: p.isMandatoryForCoreService,
        retentionLabel: p.retentionLabel,
        crossBorderTransfer: p.crossBorderTransfer,
      })),
      darkPatternSelfCheck: isDarkPatternFreeSelfCheck(),
      disclaimer:
        'Engineering privacy notice metadata. Final legal review by Indian counsel is required before broad public launch.',
    });
  });

  router.post('/dual-deadline', verifyFirebaseIdToken, verifyAppCheck, requireAdmin, (req, res) => {
    const parsed = DualDeadlineSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Provide a valid ISO-8601 detectedAt timestamp and boolean flags for certInRequired / dpdpBreachRequired.',
      });
    }
    const deadlines = calculateDualIncidentDeadlines(parsed.data.detectedAt, {
      certInRequired: parsed.data.certInRequired,
      dpdpBreachRequired: parsed.data.dpdpBreachRequired,
    });
    return res.json({
      ...deadlines,
      separationNote:
        'CERT-In cyber incident reporting (6 hours from noticing, active 2022 Directions) is strictly separate from DPDP Rule 7 personal data breach notification (initial without delay + 72-hour detailed report, commencing 13 May 2027).',
    });
  });

  return router;
}
