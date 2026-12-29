import { getLanguageMeta } from './i18n';
import { GU_INSTRUCTIONS } from './fieldInstructionsGu';
import { MR_INSTRUCTIONS } from './fieldInstructionsMr';
import {
  getLoadedPackFieldInstruction,
  getLoadedPackHasCompleteFieldInstructions,
  getLoadedPackSpokenLabels,
} from '../lib/languagePackManager';

export interface FieldInstruction {
  fieldId: string;
  required: boolean;
  label: string;
  explanation: string;
  example: string;
  restriction?: string;
}

export type FieldInstructionId =
  | 'fullName'
  | 'legalName'
  | 'email'
  | 'mobile'
  | 'loginPassword'
  | 'password'
  | 'confirmPassword'
  | 'preferredLanguage'
  | 'preferredLocality'
  | 'operatingLocality'
  | 'residentialAddress'
  | 'primaryCategory'
  | 'subcategories'
  | 'skills'
  | 'yearsExperience'
  | 'visitCharge'
  | 'workingDays'
  | 'workingHours'
  | 'proDescription'
  | 'locationSearch'
  | 'problemDescription'
  | 'feedbackMessage'
  | 'complaintDescription'
  | 'licenseRef'
  | 'termsAcceptance'
  | 'aiConsent';

const EN_INSTRUCTIONS: Record<FieldInstructionId, Omit<FieldInstruction, 'fieldId'>> = {
  fullName: {
    required: true,
    label: 'Full Name',
    explanation: 'Enter the name professionals should see on your booking request. This helps identify you accurately during a service visit.',
    example: 'For example: Anita Rao',
  },
  legalName: {
    required: true,
    label: 'Full Legal Name',
    explanation: 'Enter your official full name exactly as shown on your government record. Verification reviewers use this to confirm eligibility privately.',
    example: 'For example: Rajesh Kumar Sharma',
    restriction: 'Do not enter nicknames or business-only titles here.',
  },
  email: {
    required: true,
    label: 'Email Address',
    explanation: 'Provide an active email address to receive booking updates, receipts, and account security notices.',
    example: 'For example: name@example.com',
  },
  mobile: {
    required: true,
    label: 'Mobile Number',
    explanation: 'Enter a working 10-digit Indian mobile number so confirmed service professionals can coordinate arrival details after agreement.',
    example: 'For example: +91 9876543210',
    restriction: 'Your number is kept private until a booking is confirmed.',
  },
  loginPassword: {
    required: true,
    label: 'Password',
    explanation: 'Enter the password associated with your DURUSTO account.',
    example: 'Use your existing account password.',
    restriction: 'Never share your password with anyone.',
  },
  password: {
    required: true,
    label: 'Password',
    explanation: 'Choose a strong password with at least 8 characters combining letters and numbers to protect your account.',
    example: 'At least 8 characters long.',
    restriction: 'Do not reuse passwords from other apps or share this password with anyone.',
  },
  confirmPassword: {
    required: true,
    label: 'Confirm Password',
    explanation: 'Type the exact same password again to make sure there are no spelling mistakes.',
    example: 'Must match the password above.',
  },
  preferredLanguage: {
    required: false,
    label: 'Preferred Language',
    explanation: 'Select the language you prefer for menus, form guidance, and voice instructions across DURUSTO.',
    example: 'For example: Hindi, Tamil, Bengali, or English.',
  },
  preferredLocality: {
    required: true,
    label: 'Preferred Locality',
    explanation: 'Select the area or PIN code where you usually need services. We use this to show nearby available professionals.',
    example: 'For example: Indiranagar, Bengaluru 560038',
    restriction: 'Your exact house or street address is never shown publicly.',
  },
  operatingLocality: {
    required: true,
    label: 'Service Operating Locality',
    explanation: 'Select the main area or PIN code where you offer services. Customers nearby will see your approximate service zone.',
    example: 'For example: Koramangala, Bengaluru 560034',
    restriction: 'Do not enter your private flat number here.',
  },
  residentialAddress: {
    required: true,
    label: 'Private Residential Address',
    explanation: 'Enter your complete residential address for private verification review. This helps protect customers and keeps the platform accountable.',
    example: 'House or flat number, street name, area, city, and PIN code.',
    restriction: 'Strictly private — never displayed publicly to customers. Do not paste Aadhaar or PAN numbers here.',
  },
  primaryCategory: {
    required: true,
    label: 'Primary Service Category',
    explanation: 'Choose the main trade or service area you are trained to perform safely.',
    example: 'For example: Plumbing, Electrical, or AC Repair.',
  },
  subcategories: {
    required: true,
    label: 'Qualified Subcategories',
    explanation: 'Select every specific task you are qualified and equipped to complete. Customers filter requests by these exact skills.',
    example: 'Select at least one option such as Tap and pipe repair.',
  },
  skills: {
    required: false,
    label: 'Specific Skills',
    explanation: 'List extra tools, appliances, or specialized repair skills separated by commas.',
    example: 'For example: Leak detection, Geyser fitting, UPVC pipe repair',
  },
  yearsExperience: {
    required: false,
    label: 'Years of Experience',
    explanation: 'Enter how many years of hands-on experience you have in your chosen trade.',
    example: 'For example: 5',
    restriction: 'Enter a whole number between 0 and 60.',
  },
  visitCharge: {
    required: false,
    label: 'Visit Charge',
    explanation: 'Enter your standard inspection or visit fee in Indian Rupees before repair parts or extra labor.',
    example: 'For example: 150',
    restriction: 'Always disclosed honestly before a customer confirms booking.',
  },
  workingDays: {
    required: false,
    label: 'Working Days',
    explanation: 'Select the days of the week you are generally available to accept service appointments.',
    example: 'Tap each day such as Mon through Sat.',
  },
  workingHours: {
    required: false,
    label: 'Working Hours',
    explanation: 'Enter your typical daily start and end times so customers request slots that match your schedule.',
    example: 'For example: 09:00 – 19:00',
  },
  proDescription: {
    required: false,
    label: 'Professional Description',
    explanation: 'Write a short, honest summary about your hands-on experience, tools, and safety practices so customers can trust your profile.',
    example: 'For example: 6 years handling bathroom plumbing, leak diagnosis, and water pump fixes.',
    restriction: 'Do not include private phone numbers or identity numbers in this public bio.',
  },
  locationSearch: {
    required: false,
    label: 'Location Search',
    explanation: 'Type a locality name, city, state, or 6-digit Indian PIN code to find real areas and pin your location on the map.',
    example: 'For example: 560038 or Indiranagar, Bengaluru',
  },
  problemDescription: {
    required: true,
    label: 'Problem Description',
    explanation: 'Describe what went wrong, where it is happening, and how urgent it is. You can type or speak in your chosen language.',
    example: 'For example: My kitchen sink pipe is leaking continuously beneath the tap.',
    restriction: 'Do not share passwords, OTPs, or payment PINs.',
  },
  feedbackMessage: {
    required: true,
    label: 'Feedback Details',
    explanation: 'Share ideas, accessibility notes, or interface bugs to help improve DURUSTO.',
    example: 'For example: The slot picker buttons could be larger on small phones.',
    restriction: 'For booking disputes or safety emergencies, use the official Complaint workflow instead.',
  },
  complaintDescription: {
    required: true,
    label: 'Complaint Description',
    explanation: 'Explain clearly what happened, when it occurred, and what outcome you are requesting so our team can review your case.',
    example: 'Include dates, booking reference, and any agreed estimate differences.',
    restriction: 'Avoid pasting sensitive identity documents or passwords.',
  },
  licenseRef: {
    required: false,
    label: 'License or Certificate Reference',
    explanation: 'If you hold a trade license, ITI certificate, or electrical permit, enter the reference label only so reviewers can verify it later.',
    example: 'For example: Wireman Permit 2024 (optional)',
    restriction: 'Do not enter raw Aadhaar, PAN, or bank account numbers.',
  },
  termsAcceptance: {
    required: true,
    label: 'Terms of Service',
    explanation: 'Review and affirmatively accept DURUSTO Terms of Service and acknowledge the Privacy Policy to activate your live account.',
    example: 'Required once per policy version; never pre-checked.',
  },
  aiConsent: {
    required: false,
    label: 'Optional AI Assistance',
    explanation: 'Choose whether to allow automated problem-description assistance to suggest service categories. You can always browse categories manually.',
    example: 'Strictly OFF by default and changeable anytime in Privacy & Rights.',
  },
};

const HI_INSTRUCTIONS: Record<FieldInstructionId, Omit<FieldInstruction, 'fieldId'>> = {
  fullName: {
    required: true,
    label: 'पूरा नाम',
    explanation: 'वह नाम लिखें जो आपकी बुकिंग के समय कारीगर को दिखाई देगा। यह सेवा के दौरान सही पहचान के लिए ज़रूरी है।',
    example: 'उदाहरण: अनीता राव',
  },
  legalName: {
    required: true,
    label: 'आधिकारिक पूरा नाम',
    explanation: 'अपना पूरा नाम बिल्कुल वैसा ही लिखें जैसा आपके सरकारी रिकॉर्ड में है। सत्यापन टीम इसका उपयोग निजी जाँच के लिए करती है।',
    example: 'उदाहरण: राजेश कुमार शर्मा',
    restriction: 'यहाँ उपनाम या केवल दुकान का नाम न लिखें।',
  },
  email: {
    required: true,
    label: 'ईमेल पता',
    explanation: 'बुकिंग अपडेट, रसीद और सुरक्षा सूचनाएँ पाने के लिए अपना सक्रिय ईमेल पता दर्ज करें।',
    example: 'उदाहरण: name@example.com',
  },
  mobile: {
    required: true,
    label: 'मोबाइल नंबर',
    explanation: 'अपना चालू 10 अंकों का भारतीय मोबाइल नंबर लिखें ताकि बुकिंग पक्की होने के बाद आने-जाने का समय तय हो सके।',
    example: 'उदाहरण: +91 9876543210',
    restriction: 'बुकिंग पक्की होने से पहले आपका नंबर निजी रहता है।',
  },
  loginPassword: {
    required: true,
    label: 'पासवर्ड',
    explanation: 'अपने DURUSTO खाते से जुड़ा पासवर्ड दर्ज करें।',
    example: 'अपना मौजूदा खाता पासवर्ड लिखें।',
    restriction: 'अपना पासवर्ड किसी के साथ साझा न करें।',
  },
  password: {
    required: true,
    label: 'पासवर्ड',
    explanation: 'अपने खाते की सुरक्षा के लिए कम से कम 8 अक्षरों और संख्याओं वाला मज़बूत पासवर्ड चुनें।',
    example: 'कम से कम 8 अक्षर।',
    restriction: 'किसी और ऐप का पासवर्ड दोबारा न लगाएँ और इसे किसी के साथ साझा न करें।',
  },
  confirmPassword: {
    required: true,
    label: 'पासवर्ड की पुष्टि करें',
    explanation: 'कोई गलती न हो इसलिए वही पासवर्ड दोबारा लिखें।',
    example: 'ऊपर दिए गए पासवर्ड से बिल्कुल मेल खाना चाहिए।',
  },
  preferredLanguage: {
    required: false,
    label: 'पसंदीदा भाषा',
    explanation: 'वह भाषा चुनें जिसमें आप DURUSTO के मेनू, फॉर्म निर्देश और आवाज़ मार्गदर्शन चाहते हैं।',
    example: 'उदाहरण: हिन्दी, मराठी, तमिल या अंग्रेज़ी।',
  },
  preferredLocality: {
    required: true,
    label: 'पसंदीदा इलाका',
    explanation: 'वह क्षेत्र या पिन कोड चुनें जहाँ आपको आमतौर पर सेवा चाहिए। इससे आपके आस-पास के कारीगर दिखाई देते हैं।',
    example: 'उदाहरण: इंदिरानगर, बेंगलुरु 560038',
    restriction: 'आपका पूरा घर या गली का पता सार्वजनिक रूप से नहीं दिखाया जाता।',
  },
  operatingLocality: {
    required: true,
    label: 'सेवा कार्य क्षेत्र',
    explanation: 'वह मुख्य इलाका या पिन कोड चुनें जहाँ आप सेवा देते हैं। आस-पास के ग्राहक आपका कार्य क्षेत्र देख सकेंगे।',
    example: 'उदाहरण: कोरमंगला, बेंगलुरु 560034',
    restriction: 'यहाँ अपने निजी घर का फ्लैट नंबर न लिखें।',
  },
  residentialAddress: {
    required: true,
    label: 'निजी निवास पता',
    explanation: 'सत्यापन रिकॉर्ड के लिए अपना पूरा निवास पता दर्ज करें। यह ग्राहकों की सुरक्षा और जवाबदेही बनाए रखने के लिए ज़रूरी है।',
    example: 'मकान नंबर, गली का नाम, इलाका, शहर और पिन कोड।',
    restriction: 'पूरी तरह निजी — ग्राहकों को कभी नहीं दिखाया जाता। आधार या पैन नंबर यहाँ न लिखें।',
  },
  primaryCategory: {
    required: true,
    label: 'मुख्य सेवा श्रेणी',
    explanation: 'वह मुख्य काम चुनें जिसे करने के लिए आप प्रशिक्षित और सक्षम हैं।',
    example: 'उदाहरण: प्लंबिंग, इलेक्ट्रिकल या एसी रिपेयर।',
  },
  subcategories: {
    required: true,
    label: 'योग्य उप-श्रेणियाँ',
    explanation: 'वे सभी काम चुनें जो आप सुरक्षित रूप से कर सकते हैं। ग्राहक इन्हीं योग्यताओं के आधार पर कारीगर चुनते हैं।',
    example: 'कम से कम एक विकल्प चुनें, जैसे नल और पाइप रिपेयर।',
  },
  skills: {
    required: false,
    label: 'विशेष कौशल',
    explanation: 'अपने अतिरिक्त उपकरणों या विशेषज्ञ कामों को कॉमा लगाकर लिखें।',
    example: 'उदाहरण: लीक जाँच, गीज़र फिटिंग, पाइप बदलना',
  },
  yearsExperience: {
    required: false,
    label: 'अनुभव के वर्ष',
    explanation: 'बताएँ कि आपको इस काम में कितने वर्षों का व्यावहारिक अनुभव है।',
    example: 'उदाहरण: 5',
    restriction: '0 से 60 के बीच कोई संख्या दर्ज करें।',
  },
  visitCharge: {
    required: false,
    label: 'विज़िट शुल्क',
    explanation: 'सामान या मरम्मत खर्च से पहले अपना सामान्य निरीक्षण या विज़िट शुल्क रुपयों में लिखें।',
    example: 'उदाहरण: 150',
    restriction: 'बुकिंग पुष्टि से पहले यह शुल्क ग्राहक को स्पष्ट रूप से दिखता है।',
  },
  workingDays: {
    required: false,
    label: 'काम के दिन',
    explanation: 'सप्ताह के वे दिन चुनें जब आप सामान्यतः सेवा देने के लिए उपलब्ध रहते हैं।',
    example: 'सोम से शनि जैसे दिन चुनें।',
  },
  workingHours: {
    required: false,
    label: 'काम के घंटे',
    explanation: 'अपना सामान्य शुरू और बंद होने का समय लिखें ताकि ग्राहक उसी समय बुकिंग अनुरोध भेजें।',
    example: 'उदाहरण: 09:00 – 19:00',
  },
  proDescription: {
    required: false,
    label: 'पेशेवर विवरण',
    explanation: 'अपने अनुभव, औज़ारों और सुरक्षा तरीकों के बारे में छोटा और सच्चा विवरण लिखें।',
    example: 'उदाहरण: बाथरूम प्लंबिंग, लीकेज जाँच और पानी पंप मरम्मत में 6 साल का अनुभव।',
    restriction: 'यहाँ निजी फ़ोन नंबर या पहचान पत्र नंबर न लिखें।',
  },
  locationSearch: {
    required: false,
    label: 'स्थान खोज',
    explanation: 'असली इलाका खोजने और मानचित्र पर पिन लगाने के लिए इलाका, शहर, राज्य या 6 अंकों का भारतीय पिन कोड लिखें।',
    example: 'उदाहरण: 560038 या इंदिरानगर, बेंगलुरु',
  },
  problemDescription: {
    required: true,
    label: 'समस्या का विवरण',
    explanation: 'लिखें या बोलकर बताएँ कि क्या समस्या है, कहाँ हो रही है और कितनी ज़रूरी है।',
    example: 'उदाहरण: मेरी रसोई के सिंक का पाइप लगातार टपक रहा है।',
    restriction: 'पासवर्ड, OTP या बैंक पिन साझा न करें।',
  },
  feedbackMessage: {
    required: true,
    label: 'सुझाव विवरण',
    explanation: 'DURUSTO को बेहतर बनाने के लिए अपने विचार, समस्या या सुधार सुझाव लिखें।',
    example: 'उदाहरण: छोटे फ़ोन पर समय चुनने वाले बटन बड़े होने चाहिए।',
    restriction: 'बुकिंग विवाद या सुरक्षा समस्या के लिए आधिकारिक शिकायत प्रणाली का उपयोग करें।',
  },
  complaintDescription: {
    required: true,
    label: 'शिकायत का विवरण',
    explanation: 'स्पष्ट रूप से बताएँ कि क्या हुआ, कब हुआ और आप क्या समाधान चाहते हैं।',
    example: 'तिथि, बुकिंग नंबर और शुल्क अंतर जैसी जानकारी लिखें।',
    restriction: 'संवेदनशील पहचान पत्र या पासवर्ड न लिखें।',
  },
  licenseRef: {
    required: false,
    label: 'लाइसेंस या प्रमाण-पत्र संदर्भ',
    explanation: 'यदि आपके पास ट्रेड लाइसेंस, ITI प्रमाण-पत्र या परमिट है, तो केवल उसका संदर्भ नाम लिखें।',
    example: 'उदाहरण: वायरमैन परमिट 2024 (वैकल्पिक)',
    restriction: 'आधार, पैन या बैंक खाता नंबर यहाँ न लिखें।',
  },
  termsAcceptance: {
    required: true,
    label: 'सेवा की शर्तें',
    explanation: 'अपना लाइव खाता चालू करने के लिए सेवा की शर्तें पढ़कर स्वीकार करें और गोपनीयता नीति देखें।',
    example: 'यह पहले से टिक नहीं होता; आप स्वयं स्वीकार करते हैं।',
  },
  aiConsent: {
    required: false,
    label: 'वैकल्पिक AI सहायता',
    explanation: 'चुनें कि क्या आप सेवा श्रेणी सुझाने के लिए स्वचालित समस्या-सहायता चालू करना चाहते हैं। आप खुद भी श्रेणी चुन सकते हैं।',
    example: 'डिफ़ॉल्ट रूप से बंद; गोपनीयता सेटिंग्स से कभी भी बदल सकते हैं।',
  },
};

function isExactOrSubtag(lang: string, base: string): boolean {
  return lang === base || lang.startsWith(`${base}-`);
}

export function hasNativeFieldInstructions(lang: string): boolean {
  if (
    lang === 'en' ||
    lang === 'en-IN' ||
    isExactOrSubtag(lang, 'hi') ||
    isExactOrSubtag(lang, 'gu') ||
    isExactOrSubtag(lang, 'mr')
  ) {
    return true;
  }
  return getLoadedPackHasCompleteFieldInstructions(lang);
}

export function getFieldInstruction(fieldId: FieldInstructionId, lang: string): FieldInstruction {
  let base: Omit<FieldInstruction, 'fieldId'>;
  if (isExactOrSubtag(lang, 'hi')) base = HI_INSTRUCTIONS[fieldId];
  else if (isExactOrSubtag(lang, 'gu')) base = GU_INSTRUCTIONS[fieldId];
  else if (isExactOrSubtag(lang, 'mr')) base = MR_INSTRUCTIONS[fieldId];
  else {
    const packInstr = getLoadedPackFieldInstruction(lang, fieldId);
    base = packInstr || EN_INSTRUCTIONS[fieldId];
  }
  return {
    fieldId,
    ...base,
  };
}

/**
 * Formats a natural, context-aware spoken prompt for the Read-Aloud button.
 */
export function buildSpokenFieldPrompt(fieldId: FieldInstructionId, lang: string): string {
  const info = getFieldInstruction(fieldId, lang);
  const packLabels = getLoadedPackSpokenLabels(lang);
  let reqText: string;
  if (isExactOrSubtag(lang, 'hi')) {
    reqText = info.required ? 'यह जानकारी अनिवार्य है।' : 'यह जानकारी वैकल्पिक है।';
  } else if (isExactOrSubtag(lang, 'gu')) {
    reqText = info.required ? 'આ માહિતી જરૂરી છે.' : 'આ માહિતી વૈકલ્પિક છે.';
  } else if (isExactOrSubtag(lang, 'mr')) {
    reqText = info.required ? 'ही माहिती आवश्यक आहे.' : 'ही माहिती ऐच्छिक आहे.';
  } else if (packLabels.requiredLabel && packLabels.optionalLabel) {
    reqText = info.required ? packLabels.requiredLabel : packLabels.optionalLabel;
  } else {
    reqText = info.required ? 'This field is required.' : 'This field is optional.';
  }
  const parts = [info.label + '.', reqText, info.explanation, info.example];
  if (info.restriction) parts.push(info.restriction);
  return parts.join(' ');
}

export function getInstructionLocaleNote(lang: string): string | null {
  const meta = getLanguageMeta(lang);
  if (hasNativeFieldInstructions(meta.code)) return null;
  return `Detailed field guidance is currently provided in English for ${meta.englishLabel}. Audio playback will not substitute English under a ${meta.englishLabel} voice tag.`;
}
