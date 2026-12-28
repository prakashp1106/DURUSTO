import heroEntryImg from '../assets/images/durusto_hero_entry_1798021946712.jpg';
import userAvatarSampleImg from '../assets/images/user_avatar_sample_1798021948545.jpg';
import proAvatarPlumberImg from '../assets/images/pro_avatar_plumber_1798021946113.jpg';
import proAvatarElectricianImg from '../assets/images/pro_avatar_electrician_1798021946192.jpg';
import proAvatarAcImg from '../assets/images/pro_avatar_ac_1798021947950.jpg';
import { SERVICE_CATEGORIES } from './categories';
import type {
  AiClassificationResult,
  AuditLogRecord,
  ComplaintRecord,
  ProfessionalProfile,
  RepairCardRecord,
  ServiceRequestRecord,
} from '../types';

export const HERO_ENTRY_IMAGE = heroEntryImg;
export const USER_AVATAR_IMAGE = userAvatarSampleImg;

export const SAMPLE_PROFESSIONALS: ProfessionalProfile[] = [
  {
    uid: 'demo_pro_ramesh',
    displayName: 'Ramesh Kulkarni',
    legalName: 'Ramesh Shrikant Kulkarni',
    photoUrl: proAvatarPlumberImg,
    primaryCategory: 'plumbing',
    secondaryCategories: ['installation-handyman'],
    subcategories: ['Water leakage', 'Tap and pipe repair', 'Drain blockage', 'Bathroom fittings', 'Flush and shower repair'],
    skills: ['Concealed pipe leak detection', 'Ceramic cartridge replacement', 'CPVC & UPVC pressure testing', 'Flush tank rebuilds'],
    specializations: ['Bathroom fittings', 'Overhead tank & motor plumbing'],
    yearsExperience: 8,
    description: 'Residential plumbing specialist focused on clean leak diagnosis, transparent parts lists, and pressure-tested repairs with before/after records.',
    serviceAreas: ['Indiranagar', 'Koramangala', 'Domlur'],
    locality: 'Indiranagar, 0.9 km',
    lat: 12.9719,
    lng: 77.6412,
    distanceKm: 0.9,
    visitCharge: 150,
    expectedArrivalMin: 28,
    availability: 'AVAILABLE',
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    workingHours: '08:30 – 20:00',
    verificationStatus: 'Fully Eligible',
    verificationSnapshotLabel: 'Identity & Address Checked · Police Certificate Reviewed (Sample)',
    isEligible: true,
    completedJobs: 148,
    confirmedResolutions: 143,
    rating: 4.8,
    responseRate: 96,
    cancellationRate: 2,
    disputeCount: 1,
    isDemo: true,
    createdAt: '2026-01-14T08:00:00.000Z',
    updatedAt: '2026-12-20T09:00:00.000Z',
  },
  {
    uid: 'demo_pro_arjun',
    displayName: 'Arjun Nair',
    legalName: 'Arjun Menon Nair',
    photoUrl: proAvatarElectricianImg,
    primaryCategory: 'electrical',
    secondaryCategories: ['electronics-tech'],
    subcategories: ['Switch and socket repair', 'Short circuits', 'MCB and electrical panel issues', 'Fan and light installation', 'Earthing problems'],
    skills: ['MCB load balancing', 'Short circuit tracing', 'Modular switchboard rewiring', 'Inverter changeover wiring'],
    specializations: ['Residential safety audits', 'Inverter & earthing'],
    yearsExperience: 10,
    description: 'Licensed domestic wireman handling fault isolation, MCB panels, earthing checks, and inverter integration with strict safety verification.',
    serviceAreas: ['Indiranagar', 'Ulsoor', 'HAL 2nd Stage'],
    locality: 'Ulsoor, 1.4 km',
    lat: 12.9817,
    lng: 77.6285,
    distanceKm: 1.4,
    visitCharge: 180,
    expectedArrivalMin: 35,
    availability: 'AVAILABLE',
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    workingHours: '09:00 – 20:30',
    verificationStatus: 'Fully Eligible',
    verificationSnapshotLabel: 'Identity, License & Police Check Reviewed (Sample)',
    isEligible: true,
    completedJobs: 214,
    confirmedResolutions: 209,
    rating: 4.9,
    responseRate: 98,
    cancellationRate: 1,
    disputeCount: 0,
    isDemo: true,
    createdAt: '2025-11-02T08:00:00.000Z',
    updatedAt: '2026-12-19T12:00:00.000Z',
  },
  {
    uid: 'demo_pro_meera',
    displayName: 'Meera Deshmukh',
    legalName: 'Meera Vijay Deshmukh',
    photoUrl: proAvatarAcImg,
    primaryCategory: 'ac-cooling',
    secondaryCategories: ['home-appliances'],
    subcategories: ['AC servicing', 'Cooling problems', 'Water leakage', 'Gas leakage diagnosis', 'Washing machine repair', 'RO and water purifier repair'],
    skills: ['Split AC coil cleaning', 'Refrigerant leak testing', 'Drain line clearing', 'Inverter PCB fault check'],
    specializations: ['Split & window AC cooling', 'RO & washing machines'],
    yearsExperience: 6,
    description: 'HVAC and home appliance technician specializing in energy-efficient cooling diagnostics, honest refrigerant checks, and documented maintenance.',
    serviceAreas: ['Koramangala', 'Indiranagar', 'HSR Sector 1'],
    locality: 'Koramangala, 1.9 km',
    lat: 12.9352,
    lng: 77.6245,
    distanceKm: 1.9,
    visitCharge: 200,
    expectedArrivalMin: 40,
    availability: 'AVAILABLE',
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    workingHours: '09:00 – 19:00',
    verificationStatus: 'Fully Eligible',
    verificationSnapshotLabel: 'Identity & Technical Eligibility Checked (Sample)',
    isEligible: true,
    completedJobs: 112,
    confirmedResolutions: 108,
    rating: 4.7,
    responseRate: 94,
    cancellationRate: 3,
    disputeCount: 0,
    isDemo: true,
    createdAt: '2026-03-08T08:00:00.000Z',
    updatedAt: '2026-12-21T10:30:00.000Z',
  },
  {
    uid: 'demo_pro_karthik',
    displayName: 'Karthik Reddy',
    legalName: 'Karthik Prasad Reddy',
    photoUrl: proAvatarPlumberImg,
    primaryCategory: 'plumbing',
    secondaryCategories: ['civil'],
    subcategories: ['Water leakage', 'Tap and pipe repair', 'Kitchen fittings', 'Water tank and motor repair'],
    skills: ['Motor priming & valve replacement', 'Kitchen sink trap installation', 'Leak sealing'],
    specializations: ['New plumbing maintenance', 'Quick tap & sink fixes'],
    yearsExperience: 2,
    description: 'Growing plumbing technician building a transparent track record through clear visit charges and documented job cards.',
    serviceAreas: ['Domlur', 'Indiranagar'],
    locality: 'Domlur, 2.2 km',
    lat: 12.9609,
    lng: 77.6387,
    distanceKm: 2.2,
    visitCharge: 120,
    expectedArrivalMin: 32,
    availability: 'AVAILABLE',
    workingDays: ['Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    workingHours: '08:00 – 19:30',
    verificationStatus: 'Professional Eligibility Checked',
    verificationSnapshotLabel: 'Identity & Address Verified · Police check pending (Sample)',
    isEligible: true,
    completedJobs: 18,
    confirmedResolutions: 17,
    rating: 4.6,
    responseRate: 91,
    cancellationRate: 0,
    disputeCount: 0,
    isDemo: true,
    createdAt: '2026-09-12T08:00:00.000Z',
    updatedAt: '2026-12-22T07:45:00.000Z',
  },
  {
    uid: 'demo_pro_pending',
    displayName: 'Siddharth Verma',
    legalName: 'Siddharth Anand Verma',
    photoUrl: proAvatarElectricianImg,
    primaryCategory: 'electrical',
    secondaryCategories: ['locksmith'],
    subcategories: ['Switch and socket repair', 'CCTV installation'],
    skills: ['Basic switch wiring', 'IP camera mounting'],
    specializations: ['CCTV & lighting'],
    yearsExperience: 4,
    description: 'Onboarding applicant awaiting final document and eligibility review before receiving service requests.',
    serviceAreas: ['Indiranagar'],
    locality: 'Indiranagar, 1.1 km',
    lat: 12.9765,
    lng: 77.6442,
    distanceKm: 1.1,
    visitCharge: 140,
    expectedArrivalMin: 30,
    availability: 'OFFLINE',
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    workingHours: '10:00 – 18:00',
    verificationStatus: 'Verification Pending',
    verificationSnapshotLabel: 'Documents Submitted — Pending Admin Review (Not eligible yet)',
    isEligible: false,
    completedJobs: 0,
    confirmedResolutions: 0,
    rating: 0,
    responseRate: 0,
    cancellationRate: 0,
    disputeCount: 0,
    residentialAddress: '14, 2nd Cross, HAL Layout (Private to Admin)',
    documents: [
      {
        id: 'doc_1',
        type: 'IDENTITY_COMPLIANT',
        label: 'Masked Identity Verification Summary',
        fileName: 'id_check_summary.pdf',
        status: 'SUBMITTED',
        referenceLast4: '4821',
        uploadedAt: '2026-12-20T09:15:00.000Z',
      },
      {
        id: 'doc_2',
        type: 'LICENSE',
        label: 'Electrical Wireman Permit Copy',
        fileName: 'wireman_permit_2026.pdf',
        status: 'SUBMITTED',
        referenceLast4: '9024',
        uploadedAt: '2026-12-20T09:18:00.000Z',
      },
    ],
    isDemo: true,
    createdAt: '2026-12-20T09:00:00.000Z',
    updatedAt: '2026-12-20T09:20:00.000Z',
  },
];

export const INITIAL_SAMPLE_REPAIR_CARDS: RepairCardRecord[] = [
  {
    id: 'DR-2026-4812',
    requestId: 'req_sample_1',
    userId: 'demo_user_anita',
    proId: 'demo_pro_ramesh',
    proName: 'Ramesh Kulkarni',
    proVerificationSnapshot: 'Identity & Address Checked · Police Certificate Reviewed (Sample)',
    categoryId: 'plumbing',
    subcategory: 'Tap and pipe repair',
    problemText: 'Kitchen mixer tap had steady dripping from the swivel joint even when fully closed.',
    aiRecommendedCategory: 'Plumbing',
    visitCharge: 150,
    initialEstimate: 450,
    approvedEstimate: 450,
    additionalWorkTotal: 0,
    finalReportedPrice: 600,
    customerConfirmedPaid: 600,
    hasPriceDiscrepancy: false,
    beforeEvidenceSummary: 'Before video recorded (34 sec, local sample record)',
    afterEvidenceSummary: 'After video recorded (31 sec, leak-free check)',
    completionStatus: 'Reported complete · Completion OTP acknowledged',
    resolutionStatus: 'RESOLVED',
    warrantyNote: '30-day cartridge seating warranty offered by professional',
    feedback: { rating: 5, comment: 'Arrived on time, replaced the ceramic cartridge, showed pressure check before leaving.' },
    timeline: [
      { at: '2026-12-10T10:15:00.000Z', actor: 'Anita Rao', label: 'Problem confirmed & sent to 2 professionals', status: 'SENT_TO_PROVIDERS' },
      { at: '2026-12-10T10:21:00.000Z', actor: 'Ramesh Kulkarni', label: 'Provisionally accepted request', status: 'PROVISIONALLY_ACCEPTED' },
      { at: '2026-12-10T10:28:00.000Z', actor: 'Both parties', label: 'Mutual agreement v1 confirmed; exact address unlocked', status: 'CONFIRMED' },
      { at: '2026-12-10T11:02:00.000Z', actor: 'Ramesh Kulkarni', label: 'Reported complete', status: 'COMPLETED_PROVIDER_REPORTED' },
      { at: '2026-12-10T11:10:00.000Z', actor: 'Anita Rao', label: 'Customer confirmed problem resolved', status: 'USER_CONFIRMED_RESOLVED' },
    ],
    isDemo: true,
    createdAt: '2026-12-10T10:15:00.000Z',
    updatedAt: '2026-12-10T11:10:00.000Z',
  },
  {
    id: 'DR-2026-4903',
    requestId: 'req_sample_2',
    userId: 'demo_user_anita',
    proId: 'demo_pro_arjun',
    proName: 'Arjun Nair',
    proVerificationSnapshot: 'Identity, License & Police Check Reviewed (Sample)',
    categoryId: 'electrical',
    subcategory: 'MCB and electrical panel issues',
    problemText: 'Living room 16A MCB tripped repeatedly whenever the water heater and AC ran together.',
    aiRecommendedCategory: 'Electrical',
    visitCharge: 180,
    initialEstimate: 650,
    approvedEstimate: 650,
    additionalWorkTotal: 0,
    finalReportedPrice: 830,
    customerConfirmedPaid: 830,
    hasPriceDiscrepancy: false,
    beforeEvidenceSummary: 'Before panel inspection noted (sample record)',
    afterEvidenceSummary: 'Load test completed after breaker upgrade (sample record)',
    completionStatus: 'Reported complete · Confirmed by customer',
    resolutionStatus: 'RESOLVED',
    warrantyNote: '60-day workmanship warranty on breaker termination',
    feedback: { rating: 5, comment: 'Diagnosed the loose neutral immediately and balanced the load neatly.' },
    timeline: [
      { at: '2026-11-24T09:00:00.000Z', actor: 'Anita Rao', label: 'Request submitted for electrical panel inspection', status: 'SENT_TO_PROVIDERS' },
      { at: '2026-11-24T09:18:00.000Z', actor: 'Arjun Nair', label: 'Accepted and proposed visit charge', status: 'PROVISIONALLY_ACCEPTED' },
      { at: '2026-11-24T09:26:00.000Z', actor: 'Both parties', label: 'Agreement confirmed; appointment locked', status: 'CONFIRMED' },
      { at: '2026-11-24T11:45:00.000Z', actor: 'Anita Rao', label: 'Customer confirmed issue resolved', status: 'USER_CONFIRMED_RESOLVED' },
    ],
    isDemo: true,
    createdAt: '2026-11-24T09:00:00.000Z',
    updatedAt: '2026-11-24T11:45:00.000Z',
  },
  {
    id: 'DR-2026-4958',
    requestId: 'req_sample_3',
    userId: 'demo_user_anita',
    proId: 'demo_pro_meera',
    proName: 'Meera Deshmukh',
    proVerificationSnapshot: 'Identity & Technical Eligibility Checked (Sample)',
    categoryId: 'ac-cooling',
    subcategory: 'AC servicing',
    problemText: 'Bedroom split AC blowing mild air and dripping condensate down the interior wall.',
    aiRecommendedCategory: 'AC & Cooling',
    visitCharge: 200,
    initialEstimate: 750,
    approvedEstimate: 950,
    additionalWorkTotal: 200,
    finalReportedPrice: 1150,
    customerConfirmedPaid: 1150,
    hasPriceDiscrepancy: false,
    beforeEvidenceSummary: 'Before coil photo recorded (sample record)',
    afterEvidenceSummary: 'Drain line flushed and temperature delta verified (sample record)',
    completionStatus: 'Reported complete · Confirmed by customer',
    resolutionStatus: 'RESOLVED',
    warrantyNote: '30-day drain blockage warranty',
    feedback: { rating: 4, comment: 'Thorough cleaning and clear explanation before adding drain tray flush.' },
    timeline: [
      { at: '2026-10-18T14:00:00.000Z', actor: 'Anita Rao', label: 'Booking confirmed for AC cooling check', status: 'CONFIRMED' },
      { at: '2026-10-18T16:30:00.000Z', actor: 'Meera Deshmukh', label: 'Completed servicing and drain flush', status: 'COMPLETED_PROVIDER_REPORTED' },
      { at: '2026-10-18T16:45:00.000Z', actor: 'Anita Rao', label: 'Customer confirmed cooling restored', status: 'USER_CONFIRMED_RESOLVED' },
    ],
    isDemo: true,
    createdAt: '2026-10-18T14:00:00.000Z',
    updatedAt: '2026-10-18T16:45:00.000Z',
  },
];

export const INITIAL_SAMPLE_REQUESTS: ServiceRequestRecord[] = [
  {
    id: 'req_demo_active_slot',
    repairId: 'DR-2026-5104',
    userId: 'demo_user_anita',
    userName: 'Anita Rao',
    assignedProId: 'demo_pro_ramesh',
    assignedProName: 'Ramesh Kulkarni',
    categoryId: 'plumbing',
    subcategory: 'Drain blockage',
    problemText: 'Utility sink drain empties very slowly after laundry cycles. No active flooding.',
    status: 'MUTUAL_AGREEMENT_PENDING',
    visitCharge: 150,
    initialEstimate: 350,
    approvedEstimate: 0,
    additionalWork: [],
    agreementVersion: 1,
    userAgreedVersion: 0,
    proAgreedVersion: 1,
    agreements: [
      {
        version: 1,
        proposedBy: 'demo_pro_ramesh',
        proposedByRole: 'SERVICE_PROFESSIONAL',
        visitCharge: 150,
        inspectionTerms: 'On-site trap inspection and mechanical clearing quote before work begins.',
        initialEstimate: 350,
        expectedArrival: 'Tomorrow, 10:00 AM – 11:00 AM',
        additionalRequirements: 'Access to utility sink shut-off valve.',
        notes: 'Final parts quote shared before replacement.',
        userConfirmed: false,
        proConfirmed: true,
        createdAt: '2026-12-26T15:10:00.000Z',
        updatedAt: '2026-12-26T15:10:00.000Z',
      },
    ],
    slotProposalVersion: 1,
    slotProposals: [],
    invitations: [
      {
        proId: 'demo_pro_ramesh',
        proName: 'Ramesh Kulkarni',
        requestId: 'req_demo_active_slot',
        userId: 'demo_user_anita',
        status: 'ACCEPTED',
        visitCharge: 150,
        respondedAt: '2026-12-26T15:10:00.000Z',
      },
    ],
    messages: [
      {
        id: 'msg_demo_1',
        senderId: 'demo_pro_ramesh',
        senderName: 'Ramesh Kulkarni',
        senderRole: 'SERVICE_PROFESSIONAL',
        body: 'Hello! I can inspect the utility sink trap tomorrow morning. Please confirm the visit charge if that works.',
        createdAt: '2026-12-26T15:12:00.000Z',
      },
    ],
    evidence: [],
    timeline: [
      { at: '2026-12-26T14:55:00.000Z', actor: 'Anita Rao', label: 'Service request shared (sample)', status: 'SENT_TO_PROVIDERS' },
      { at: '2026-12-26T15:10:00.000Z', actor: 'Ramesh Kulkarni', label: 'Proposed visit charge ₹150 and agreement v1', status: 'MUTUAL_AGREEMENT_PENDING' },
    ],
    isDemo: true,
    createdAt: '2026-12-26T14:55:00.000Z',
    updatedAt: '2026-12-26T15:12:00.000Z',
  },
  {
    id: 'req_demo_cancelled',
    repairId: 'DR-2026-4701',
    userId: 'demo_user_anita',
    userName: 'Anita Rao',
    assignedProId: 'demo_pro_karthik',
    assignedProName: 'Karthik Reddy',
    categoryId: 'plumbing',
    subcategory: 'Kitchen fittings',
    problemText: 'Requested quote for replacing wall-mounted soap dispenser bracket.',
    status: 'CANCELLED',
    visitCharge: 120,
    initialEstimate: 0,
    approvedEstimate: 0,
    additionalWork: [],
    agreementVersion: 0,
    userAgreedVersion: 0,
    proAgreedVersion: 0,
    agreements: [],
    slotProposalVersion: 0,
    slotProposals: [],
    invitations: [],
    messages: [],
    evidence: [],
    timeline: [
      { at: '2026-11-05T09:00:00.000Z', actor: 'Anita Rao', label: 'Request created (sample)', status: 'SENT_TO_PROVIDERS' },
      { at: '2026-11-05T10:20:00.000Z', actor: 'Anita Rao', label: 'Cancelled before appointment confirmation', status: 'CANCELLED' },
    ],
    isDemo: true,
    createdAt: '2026-11-05T09:00:00.000Z',
    updatedAt: '2026-11-05T10:20:00.000Z',
  },
];

export const INITIAL_SAMPLE_COMPLAINTS: ComplaintRecord[] = [
  {
    id: 'CMP-1042',
    requestId: 'req_sample_dispute',
    repairId: 'DR-2026-3990',
    raisedBy: 'demo_user_vikram',
    raisedByName: 'Vikram Shetty (Sample)',
    againstProId: 'demo_pro_ramesh',
    againstProName: 'Ramesh Kulkarni',
    status: 'PRO_RESPONDED',
    reason: 'Additional fitting cost discrepancy',
    details: 'Customer noted an extra ₹200 coupling was replaced without separate approval prompt.',
    proResponse: 'Acknowledged. The corroded elbow cracked during tightening; willing to adjust ₹200 from the final record.',
    createdAt: '2026-12-16T14:20:00.000Z',
    updatedAt: '2026-12-17T09:10:00.000Z',
  },
];

export const INITIAL_AUDIT_LOGS: AuditLogRecord[] = [
  {
    id: 'log_1',
    actorId: 'system_seed',
    actorRole: 'ADMIN',
    action: 'VERIFICATION_QUEUE_SYNC',
    targetType: 'PROFESSIONAL',
    targetId: 'demo_pro_pending',
    summary: 'Application from Siddharth Verma queued for manual identity and license review (sample record).',
    createdAt: '2026-12-20T09:20:00.000Z',
  },
  {
    id: 'log_2',
    actorId: 'demo_pro_ramesh',
    actorRole: 'SERVICE_PROFESSIONAL',
    action: 'COMPLAINT_RESPONSE_SUBMITTED',
    targetType: 'COMPLAINT',
    targetId: 'CMP-1042',
    summary: 'Professional submitted evidence-based response to discrepancy complaint CMP-1042.',
    createdAt: '2026-12-17T09:10:00.000Z',
  },
];

export function fallbackClassifyProblem(text: string): AiClassificationResult {
  const clean = text.trim();
  let bestCat = SERVICE_CATEGORIES[0];
  let bestScore = 0;

  for (const cat of SERVICE_CATEGORIES) {
    const matches = clean.match(new RegExp(cat.keywords.source, 'gi')) || [];
    if (matches.length > bestScore) {
      bestScore = matches.length;
      bestCat = cat;
    }
  }

  if (bestScore === 0) {
    return {
      categoryId: '',
      categoryName: 'Not sure yet',
      subcategory: 'Please select closest category',
      confidence: 'LOW',
      symptoms: [],
      reason: 'Could not confidently match your description automatically. Please choose a service category below or add a bit more detail.',
      missingDetails: ['Which room, appliance, or vehicle is affected?', 'When did the issue start?'],
      followUpQuestions: [
        'Which item or area is showing the problem (for example, bathroom pipe, wall switch, AC unit, or laptop)?',
        'Is there any urgent safety issue like active sparking, flooding, or gas smell?',
      ],
      structuredSummary: clean,
      source: 'DEMO_FALLBACK',
    };
  }

  const matchedSub =
    bestCat.subcategories.find((s) =>
      s
        .toLowerCase()
        .split(/\s+/)
        .some((w) => w.length > 3 && clean.toLowerCase().includes(w))
    ) || bestCat.subcategories[0];

  return {
    categoryId: bestCat.id,
    categoryName: bestCat.nameEn,
    subcategory: matchedSub,
    confidence: bestScore >= 2 ? 'MEDIUM' : 'LOW',
    symptoms: [clean.slice(0, 120)],
    reason: `Suggested ${bestCat.nameEn} based on your description. A qualified professional should inspect on-site to confirm the exact cause.`,
    missingDetails: ['Approximate age of the fitting or appliance', 'Whether water/power shutoff is accessible'],
    followUpQuestions: [
      `Is this related specifically to "${matchedSub}" or another issue under ${bestCat.nameEn}?`,
      'When would you prefer the professional to arrive?',
    ],
    structuredSummary: `${bestCat.nameEn} — ${matchedSub}: ${clean}`,
    safetyNote:
      bestCat.id === 'electrical'
        ? 'If you notice sparks, burning smell, or heat at the switchboard, turn off the main MCB before anyone touches it.'
        : undefined,
    source: 'DEMO_FALLBACK',
  };
}

export function fairMatchScore(pro: ProfessionalProfile, categoryId: string): number {
  let score = 0;
  if (pro.isEligible) score += 100;
  if (pro.primaryCategory === categoryId) score += 40;
  else if (pro.secondaryCategories.includes(categoryId)) score += 20;
  if (pro.availability === 'AVAILABLE') score += 20;
  const resolutionRate = pro.completedJobs > 0 ? pro.confirmedResolutions / pro.completedJobs : 0.92; // Fair floor for new pros
  score += resolutionRate * 25;
  score += Math.max(0, 15 - pro.distanceKm * 3);
  score -= pro.disputeCount * 5;
  score -= pro.cancellationRate * 1.2;
  return score;
}

export function generateRepairId(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `DR-2026-${num}`;
}

export function generateDemoOtp(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}
