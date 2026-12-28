export interface LanguageOption {
  code: string;
  nativeLabel: string;
  englishLabel: string;
  coverage: 'COMPLETE' | 'CORE_UI_FALLBACK';
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'en', nativeLabel: 'English', englishLabel: 'English', coverage: 'COMPLETE' },
  { code: 'hi', nativeLabel: 'हिन्दी', englishLabel: 'Hindi', coverage: 'COMPLETE' },
  { code: 'mr', nativeLabel: 'मराठी', englishLabel: 'Marathi', coverage: 'CORE_UI_FALLBACK' },
  { code: 'bn', nativeLabel: 'বাংলা', englishLabel: 'Bengali', coverage: 'CORE_UI_FALLBACK' },
  { code: 'ta', nativeLabel: 'தமிழ்', englishLabel: 'Tamil', coverage: 'CORE_UI_FALLBACK' },
  { code: 'te', nativeLabel: 'తెలుగు', englishLabel: 'Telugu', coverage: 'CORE_UI_FALLBACK' },
  { code: 'gu', nativeLabel: 'ગુજરાતી', englishLabel: 'Gujarati', coverage: 'CORE_UI_FALLBACK' },
  { code: 'kn', nativeLabel: 'ಕನ್ನಡ', englishLabel: 'Kannada', coverage: 'CORE_UI_FALLBACK' },
  { code: 'ml', nativeLabel: 'മലയാളം', englishLabel: 'Malayalam', coverage: 'CORE_UI_FALLBACK' },
  { code: 'pa', nativeLabel: 'ਪੰਜਾਬੀ', englishLabel: 'Punjabi', coverage: 'CORE_UI_FALLBACK' },
  { code: 'or', nativeLabel: 'ଓଡ଼ିଆ', englishLabel: 'Odia', coverage: 'CORE_UI_FALLBACK' },
  { code: 'as', nativeLabel: 'অসমীয়া', englishLabel: 'Assamese', coverage: 'CORE_UI_FALLBACK' },
  { code: 'ur', nativeLabel: 'اردو', englishLabel: 'Urdu', coverage: 'CORE_UI_FALLBACK' },
  { code: 'en-IN', nativeLabel: 'English (India)', englishLabel: 'English (India)', coverage: 'COMPLETE' },
];

export type TranslationKey =
  | 'brandTagline'
  | 'entryHeading'
  | 'entrySubtitle'
  | 'roleUserTitle'
  | 'roleUserDesc'
  | 'roleUserCta'
  | 'roleProTitle'
  | 'roleProDesc'
  | 'roleProCta'
  | 'alreadyHaveAccount'
  | 'loginCta'
  | 'describeHeading'
  | 'describePlaceholder'
  | 'voiceButton'
  | 'mediaButton'
  | 'analyzeButton'
  | 'findProsButton'
  | 'editProblem'
  | 'visitCharge'
  | 'sendRequest'
  | 'estimate'
  | 'agreeTerms'
  | 'reject'
  | 'yourAddress'
  | 'startOtp'
  | 'completionOtp'
  | 'beforeVideo'
  | 'afterVideo'
  | 'skipUnsafe'
  | 'problemSolved'
  | 'resolvedYes'
  | 'resolvedPartly'
  | 'resolvedNo'
  | 'raiseConcern'
  | 'repairCard'
  | 'cancelRequest'
  | 'send'
  | 'demoNotice'
  | 'signOut'
  | 'language'
  | 'backHome'
  | 'verificationCentre'
  | 'incomingRequests'
  | 'activeBookings'
  | 'repairHistory';

const EN: Record<TranslationKey, string> = {
  brandTagline: 'Every Problem Deserves a Helping Hand.',
  entryHeading: 'How would you like to use DURUSTO?',
  entrySubtitle: 'One transparent service ecosystem connecting people who need reliable work with accountable, eligible professionals.',
  roleUserTitle: 'User',
  roleUserDesc: 'Find trusted professionals for your home, vehicle, technical, and everyday service needs.',
  roleUserCta: 'Continue as User',
  roleProTitle: 'Service Professional',
  roleProDesc: 'Join DURUSTO, showcase your expertise, receive service requests, and build a trusted professional profile.',
  roleProCta: 'Continue as Service Professional',
  alreadyHaveAccount: 'Already have an account?',
  loginCta: 'Log in',
  describeHeading: 'Describe your problem',
  describePlaceholder: 'Explain the issue in your own words — for example, "My bathroom tap is leaking continuously."',
  voiceButton: 'Speak',
  mediaButton: 'Add photo or video',
  analyzeButton: 'Analyze problem',
  findProsButton: 'Find Professionals',
  editProblem: 'Edit Problem',
  visitCharge: 'Visit charge',
  sendRequest: 'Send request to selected',
  estimate: 'Estimate',
  agreeTerms: 'Confirm agreement',
  reject: 'Decline & reselect',
  yourAddress: 'Exact service address',
  startOtp: 'Start-service OTP',
  completionOtp: 'Completion OTP',
  beforeVideo: 'Before-service evidence video (30 sec)',
  afterVideo: 'After-service evidence video (30 sec)',
  skipUnsafe: 'Unsafe or impractical to record? Record exception',
  problemSolved: 'How would you confirm the outcome?',
  resolvedYes: 'Resolved',
  resolvedPartly: 'Partially Resolved',
  resolvedNo: 'Not Resolved',
  raiseConcern: 'Raise a Concern',
  repairCard: 'Repair Card',
  cancelRequest: 'Cancel request',
  send: 'Send',
  demoNotice: 'Sample demo profiles and bookings are clearly labeled and kept separate from live accounts.',
  signOut: 'Sign out',
  language: 'Language',
  backHome: 'Home',
  verificationCentre: 'Verification Centre',
  incomingRequests: 'Incoming Requests',
  activeBookings: 'Active Bookings',
  repairHistory: 'Repair History',
};

const PARTIAL_TRANSLATIONS: Record<string, Partial<Record<TranslationKey, string>>> = {
  hi: {
    brandTagline: 'हर समस्या को एक मददगार हाथ मिलना चाहिए।',
    entryHeading: 'आप DURUSTO का उपयोग कैसे करना चाहते हैं?',
    entrySubtitle: 'विश्वसनीय काम की ज़रूरत वाले ग्राहकों और योग्य कारीगरों को जोड़ने वाला पारदर्शी सेवा प्लेटफ़ॉर्म।',
    roleUserTitle: 'ग्राहक (User)',
    roleUserDesc: 'अपने घर, वाहन, तकनीकी और रोज़मर्रा के कामों के लिए भरोसेमंद कारीगर खोजें।',
    roleUserCta: 'ग्राहक के रूप में जारी रखें',
    roleProTitle: 'सेवा पेशेवर (Service Professional)',
    roleProDesc: 'DURUSTO से जुड़ें, अपना अनुभव दिखाएँ, सेवा अनुरोध पाएँ और भरोसेमंद प्रोफ़ाइल बनाएँ।',
    roleProCta: 'पेशेवर के रूप में जारी रखें',
    alreadyHaveAccount: 'पहले से खाता है?',
    loginCta: 'लॉग इन करें',
    describeHeading: 'अपनी समस्या बताएँ',
    describePlaceholder: 'अपनी भाषा में लिखें — जैसे "मेरे बाथरूम का नल लगातार टपक रहा है।"',
    voiceButton: 'बोलकर बताएँ',
    mediaButton: 'फ़ोटो या वीडियो जोड़ें',
    analyzeButton: 'समस्या समझें',
    findProsButton: 'कारीगर खोजें',
    editProblem: 'समस्या बदलें',
    visitCharge: 'विज़िट शुल्क',
    sendRequest: 'चुने हुए कारीगरों को अनुरोध भेजें',
    estimate: 'अनुमानित खर्च',
    agreeTerms: 'शर्तों की पुष्टि करें',
    reject: 'अस्वीकार करें और फिर चुनें',
    yourAddress: 'पूरा सेवा पता',
    startOtp: 'शुरू करने का OTP',
    completionOtp: 'काम पूरा होने का OTP',
    beforeVideo: 'मरम्मत से पहले का वीडियो (30 सेकंड)',
    afterVideo: 'मरम्मत के बाद का वीडियो (30 सेकंड)',
    skipUnsafe: 'रिकॉर्ड करना असुरक्षित? कारण दर्ज करें',
    problemSolved: 'क्या समस्या हल हुई?',
    resolvedYes: 'पूरी तरह हल',
    resolvedPartly: 'थोड़ी हल',
    resolvedNo: 'हल नहीं हुई',
    raiseConcern: 'शिकायत दर्ज करें',
    repairCard: 'रिपेयर कार्ड',
    cancelRequest: 'अनुरोध रद्द करें',
    send: 'भेजें',
    demoNotice: 'डेमो डेटा और नमूना प्रोफ़ाइल स्पष्ट रूप से चिह्नित हैं और वास्तविक खातों से अलग रखे जाते हैं।',
    signOut: 'साइन आउट',
    language: 'भाषा',
    backHome: 'होम',
    verificationCentre: 'सत्यापन केंद्र',
    incomingRequests: 'आने वाले अनुरोध',
    activeBookings: 'सक्रिय बुकिंग',
    repairHistory: 'मरम्मत इतिहास',
  },
  mr: {
    brandTagline: 'फक्त रेटिंग नाही, नोंदी असलेली दुरुस्ती.',
    entryHeading: 'तुम्हाला DURUSTO कसे वापरायचे आहे?',
    roleUserTitle: 'वापरकर्ता (User)',
    roleUserCta: 'वापरकर्ता म्हणून पुढे जा',
    roleProTitle: 'सेवा व्यावसायिक',
    roleProCta: 'व्यावसायिक म्हणून पुढे जा',
    describeHeading: 'तुमची समस्या सांगा',
    findProsButton: 'कारागीर शोधा',
    visitCharge: 'भेट शुल्क',
    estimate: 'अंदाजे खर्च',
    repairCard: 'रिपेअर कार्ड',
    send: 'पाठवा',
  },
  bn: {
    brandTagline: 'শুধু রেটিং নয়, রেকর্ডসহ মেরামত।',
    entryHeading: 'আপনি কীভাবে DURUSTO ব্যবহার করতে চান?',
    roleUserTitle: 'ব্যবহারকারী (User)',
    roleUserCta: 'ব্যবহারকারী হিসেবে চালিয়ে যান',
    roleProTitle: 'সেবা পেশাদার',
    roleProCta: 'পেশাদার হিসেবে চালিয়ে যান',
    describeHeading: 'আপনার সমস্যা লিখুন',
    findProsButton: 'কারিগর খুঁজুন',
    visitCharge: 'ভিজিট চার্জ',
    repairCard: 'রিপেয়ার কার্ড',
    send: 'পাঠান',
  },
  ta: {
    brandTagline: 'மதிப்பீடு மட்டுமல்ல, பதிவுகளுடன் பழுதுபார்ப்பு.',
    entryHeading: 'DURUSTO ஐ எவ்வாறு பயன்படுத்த விரும்புகிறீர்கள்?',
    roleUserTitle: 'பயனர் (User)',
    roleUserCta: 'பயனராகத் தொடரவும்',
    roleProTitle: 'சேவை நிபுணர்',
    roleProCta: 'நிபுணராகத் தொடரவும்',
    describeHeading: 'உங்கள் பிரச்சனையை விளக்குங்கள்',
    findProsButton: 'பணியாளரைத் தேடு',
    visitCharge: 'வருகைக் கட்டணம்',
    repairCard: 'பழுது அட்டை',
    send: 'அனுப்பு',
  },
  te: {
    brandTagline: 'రేటింగ్ మాత్రమే కాదు, రికార్డులతో మరమ్మతు.',
    entryHeading: 'మీరు DURUSTO ను ఎలా ఉపయోగించాలనుకుంటున్నారు?',
    roleUserTitle: 'వినియోగదారు (User)',
    roleUserCta: 'వినియోగదారుగా కొనసాగండి',
    roleProTitle: 'సేవా నిపుణుడు',
    roleProCta: 'నిపుణుడిగా కొనసాగండి',
    describeHeading: 'మీ సమస్యను వివరించండి',
    findProsButton: 'పనివారిని వెతకండి',
    visitCharge: 'విజిట్ ఛార్జీ',
    repairCard: 'రిపేర్ కార్డ్',
    send: 'పంపు',
  },
  gu: {
    brandTagline: 'માત્ર રેટિંગ નહીં, રેકોર્ડ સાથે રિપેર.',
    entryHeading: 'તમે DURUSTO કેવી રીતે વાપરવા માંગો છો?',
    roleUserTitle: 'વપરાશકર્તા (User)',
    roleUserCta: 'વપરાશકર્તા તરીકે આગળ વધો',
    roleProTitle: 'સેવા વ્યાવસાયિક',
    roleProCta: 'વ્યાવસાયિક તરીકે આગળ વધો',
    describeHeading: 'તમારી સમસ્યા જણાવો',
    findProsButton: 'કારીગર શોધો',
    visitCharge: 'વિઝિટ ચાર્જ',
    repairCard: 'રિપેર કાર્ડ',
    send: 'મોકલો',
  },
  kn: {
    brandTagline: 'ರೇಟಿಂಗ್ ಮಾತ್ರವಲ್ಲ, ದಾಖಲೆಯೊಂದಿಗೆ ದುರಸ್ತಿ.',
    entryHeading: 'ನೀವು DURUSTO ಅನ್ನು ಹೇಗೆ ಬಳಸಲು ಬಯಸುತ್ತೀರಿ?',
    roleUserTitle: 'ಬಳಕೆದಾರ (User)',
    roleUserCta: 'ಬಳಕೆದಾರರಾಗಿ ಮುಂದುವರಿಯಿರಿ',
    roleProTitle: 'ಸೇವಾ ವೃತ್ತಿಪರ',
    roleProCta: 'ವೃತ್ತಿಪರರಾಗಿ ಮುಂದುವರಿಯಿರಿ',
    describeHeading: 'ನಿಮ್ಮ ಸಮಸ್ಯೆ ಬರೆಯಿರಿ',
    findProsButton: 'ಕೆಲಸಗಾರರನ್ನು ಹುಡುಕಿ',
    visitCharge: 'ಭೇಟಿ ಶುಲ್ಕ',
    repairCard: 'ರಿಪೇರಿ ಕಾರ್ಡ್',
    send: 'ಕಳುಹಿಸಿ',
  },
  ml: {
    brandTagline: 'റേറ്റിംഗ് മാത്രമല്ല, രേഖകളോടെ റിപ്പയർ.',
    entryHeading: 'നിങ്ങൾ DURUSTO എങ്ങനെ ഉപയോഗിക്കാൻ ആഗ്രഹിക്കുന്നു?',
    roleUserTitle: 'ഉപയോക്താവ് (User)',
    roleUserCta: 'ഉപയോക്താവായി തുടരുക',
    roleProTitle: 'സേവന പ്രൊഫഷണൽ',
    roleProCta: 'പ്രൊഫഷണലായി തുടരുക',
    describeHeading: 'നിങ്ങളുടെ പ്രശ്നം എഴുതൂ',
    findProsButton: 'തൊഴിലാളിയെ കണ്ടെത്തൂ',
    visitCharge: 'സന്ദർശന ഫീസ്',
    repairCard: 'റിപ്പയർ കാർഡ്',
    send: 'അയയ്ക്കൂ',
  },
  pa: {
    brandTagline: 'ਸਿਰਫ਼ ਰੇਟਿੰਗ ਨਹੀਂ, ਰਿਕਾਰਡ ਵਾਲੀ ਮੁਰੰਮਤ।',
    entryHeading: 'ਤੁਸੀਂ DURUSTO ਦੀ ਵਰਤੋਂ ਕਿਵੇਂ ਕਰਨਾ ਚਾਹੁੰਦੇ ਹੋ?',
    roleUserTitle: 'ਵਰਤੋਂਕਾਰ (User)',
    roleUserCta: 'ਵਰਤੋਂਕਾਰ ਵਜੋਂ ਜਾਰੀ ਰੱਖੋ',
    roleProTitle: 'ਸੇਵਾ ਪੇਸ਼ੇਵਰ',
    roleProCta: 'ਪੇਸ਼ੇਵਰ ਵਜੋਂ ਜਾਰੀ ਰੱਖੋ',
    describeHeading: 'ਆਪਣੀ ਸਮੱਸਿਆ ਲਿਖੋ',
    findProsButton: 'ਕਾਰੀਗਰ ਲੱਭੋ',
    visitCharge: 'ਵਿਜ਼ਿਟ ਫ਼ੀਸ',
    repairCard: 'ਰਿਪੇਅਰ ਕਾਰਡ',
    send: 'ਭੇਜੋ',
  },
  ur: {
    brandTagline: 'صرف ریٹنگ نہیں، ریکارڈ کے ساتھ مرمت۔',
    entryHeading: 'آپ DURUSTO کو کیسے استعمال کرنا چاہتے ہیں؟',
    roleUserTitle: 'صارف (User)',
    roleUserCta: 'صارف کے طور پر جاری رکھیں',
    roleProTitle: 'سروس پروفیشنل',
    roleProCta: 'پروفیشنل کے طور پر جاری رکھیں',
    describeHeading: 'اپنا مسئلہ بیان کریں',
    findProsButton: 'کاریگر تلاش کریں',
    visitCharge: 'وزٹ چارج',
    repairCard: 'ریپیئر کارڈ',
    send: 'بھیجیں',
  },
  or: {
    brandTagline: 'କେବଳ ରେଟିଂ ନୁହେଁ, ରେକର୍ଡ ସହ ମରାମତି।',
    entryHeading: 'ଆପଣ DURUSTO କିପରି ବ୍ୟବହାର କରିବାକୁ ଚାହାଁନ୍ତି?',
  },
  as: {
    brandTagline: 'কেৱল ৰেটিং নহয়, ৰেকৰ্ডসহ মেৰামতি।',
    entryHeading: 'আপুনি DURUSTO কেনেকৈ ব্যৱহাৰ কৰিব বিচাৰে?',
  },
};

export function tr(lang: string, key: TranslationKey): string {
  const dict = PARTIAL_TRANSLATIONS[lang];
  if (dict && dict[key]) return dict[key] as string;
  return EN[key];
}

export function getLanguageMeta(code: string): LanguageOption {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code) ?? SUPPORTED_LANGUAGES[0];
}

/**
 * Suggests a supported language from the browser locale without overriding
 * an explicitly chosen saved preference.
 */
export function detectSuggestedLanguage(): string {
  if (typeof navigator === 'undefined') return 'en';
  const raw = (navigator.language || '').trim().toLowerCase();
  if (!raw) return 'en';
  const exact = SUPPORTED_LANGUAGES.find((l) => l.code.toLowerCase() === raw);
  if (exact) return exact.code;
  const base = raw.split('-')[0];
  const baseMatch = SUPPORTED_LANGUAGES.find((l) => l.code.toLowerCase() === base);
  return baseMatch ? baseMatch.code : 'en';
}
