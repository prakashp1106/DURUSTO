import { tr, type TranslationKey } from './i18n';

export interface ServiceCategory {
  id: string;
  phase: 1 | 2 | 3 | 4;
  nameEn: string;
  nameHi: string;
  shortDesc: string;
  subcategories: string[];
  keywords: RegExp;
  requiresLicense?: boolean;
  requiresPoliceCheck?: boolean;
  pilotActive: boolean;
}

export const PHASE_META: Record<1 | 2 | 3 | 4, { title: string; subtitle: string; rollout: string }> = {
  1: {
    title: 'Essential Home Repair & Appliances',
    subtitle: 'Core everyday repair and urgent home maintenance.',
    rollout: 'Plumbing & Electrical currently open for sample booking',
  },
  2: {
    title: 'Home Improvement & Maintenance',
    subtitle: 'Structural upkeep, carpentry, painting, cleaning, and civil works.',
    rollout: 'Availability depends on verified local professionals',
  },
  3: {
    title: 'Technical, Installation & Specialized',
    subtitle: 'Security hardware, electronics, networking, and precise fittings.',
    rollout: 'Rolling out as certified specialists join your area',
  },
  4: {
    title: 'Everyday & Commercial Services',
    subtitle: 'Vehicle assistance, laundry, landscaping, shifting, and commercial upkeep.',
    rollout: 'Expanding neighbourhood by neighbourhood',
  },
};

export const SERVICE_CATEGORIES: ServiceCategory[] = [
  // Phase 1
  {
    id: 'plumbing',
    phase: 1,
    nameEn: 'Plumbing',
    nameHi: 'प्लंबिंग',
    shortDesc: 'Leaks, taps, pipes, drains, tanks, and motors.',
    subcategories: [
      'Water leakage',
      'Tap and pipe repair',
      'Drain blockage',
      'Bathroom fittings',
      'Kitchen fittings',
      'Flush and shower repair',
      'Water tank and motor repair',
      'Pipeline-related problems',
    ],
    keywords: /tap|leak|pipe|drain|flush|shower|tank|motor|paani|पानी|नल|sink|basin|water/i,
    requiresPoliceCheck: true,
    pilotActive: true,
  },
  {
    id: 'electrical',
    phase: 1,
    nameEn: 'Electrical',
    nameHi: 'बिजली',
    shortDesc: 'Switches, wiring, MCB panels, fans, and inverters.',
    subcategories: [
      'Switch and socket repair',
      'Wiring problems',
      'Short circuits',
      'Fan and light installation',
      'MCB and electrical panel issues',
      'Inverter and battery repair',
      'Earthing problems',
    ],
    keywords: /switch|socket|wir|short|mcb|fan|light|inverter|earthing|bijli|current|बिजली|पंखा|spark|power/i,
    requiresLicense: true,
    requiresPoliceCheck: true,
    pilotActive: true,
  },
  {
    id: 'ac-cooling',
    phase: 1,
    nameEn: 'AC & Cooling',
    nameHi: 'AC और कूलिंग',
    shortDesc: 'AC servicing, cooling issues, gas diagnosis, and coolers.',
    subcategories: [
      'AC servicing',
      'Cooling problems',
      'AC installation',
      'Water leakage',
      'Gas leakage diagnosis',
      'Cooler repair',
      'Ventilation problems',
    ],
    keywords: /\bac\b|air condition|cooler|thanda|ventilat|एसी|ठंडा|cooling|compressor/i,
    requiresLicense: true,
    requiresPoliceCheck: true,
    pilotActive: true,
  },
  {
    id: 'home-appliances',
    phase: 1,
    nameEn: 'Home Appliances',
    nameHi: 'घरेलू उपकरण',
    shortDesc: 'Washing machines, fridges, RO purifiers, geysers, and TVs.',
    subcategories: [
      'Washing machine repair',
      'Refrigerator repair',
      'Microwave and oven repair',
      'Dishwasher repair',
      'RO and water purifier repair',
      'Geyser repair',
      'Mixer and grinder repair',
      'Television repair',
    ],
    keywords: /washing|fridge|refrigerator|microwave|oven|dishwasher|purifier|\bro\b|geyser|mixer|grinder|television|\btv\b|heater/i,
    requiresPoliceCheck: true,
    pilotActive: true,
  },
  // Phase 2
  {
    id: 'carpentry',
    phase: 2,
    nameEn: 'Carpentry & Furniture',
    nameHi: 'बढ़ई और फ़र्नीचर',
    shortDesc: 'Doors, windows, wardrobes, hinges, and modular kitchens.',
    subcategories: [
      'Door and window repair',
      'Furniture assembly',
      'Bed, table, and chair repair',
      'Wardrobe and cupboard repair',
      'Modular kitchen work',
      'Lock and hinge repair',
    ],
    keywords: /door|window|furniture|bed|table|chair|wardrobe|cupboard|hinge|darwaza|दरवाज़ा|wood/i,
    pilotActive: false,
  },
  {
    id: 'painting',
    phase: 2,
    nameEn: 'Painting & Wall Solutions',
    nameHi: 'पेंट और दीवार',
    shortDesc: 'Interior/exterior paint, cracks, seepage, and waterproofing.',
    subcategories: [
      'Interior painting',
      'Exterior painting',
      'Wall cracks',
      'Waterproofing',
      'Dampness and seepage',
      'Wallpaper',
      'False ceiling',
    ],
    keywords: /paint|wall|crack|damp|seepage|waterproof|wallpaper|ceiling|deewar|दीवार/i,
    pilotActive: false,
  },
  {
    id: 'cleaning-pest',
    phase: 2,
    nameEn: 'Cleaning & Pest Control',
    nameHi: 'सफ़ाई और पेस्ट',
    shortDesc: 'Deep cleaning, sofa/tank cleaning, and pest management.',
    subcategories: [
      'Deep home cleaning',
      'Bathroom and kitchen cleaning',
      'Sofa and carpet cleaning',
      'Water tank cleaning',
      'Cockroach control',
      'Mosquito control',
      'Termite control',
      'Rodent control',
    ],
    keywords: /clean|sofa|carpet|cockroach|mosquito|termite|rat|rodent|pest|safai|सफ़ाई/i,
    requiresLicense: true,
    pilotActive: false,
  },
  {
    id: 'civil',
    phase: 2,
    nameEn: 'Civil & Construction',
    nameHi: 'निर्माण कार्य',
    shortDesc: 'Tiles, flooring, plastering, grouting, and renovation.',
    subcategories: [
      'Tile installation and repair',
      'Flooring',
      'Plastering and brickwork',
      'Bathroom renovation',
      'Kitchen renovation',
      'Grouting',
      'Waterproofing',
      'False ceiling work',
    ],
    keywords: /tile|floor|plaster|brick|renovat|false ceiling|grout|marble|cement/i,
    pilotActive: false,
  },
  // Phase 3
  {
    id: 'locksmith',
    phase: 3,
    nameEn: 'Locksmith & Security',
    nameHi: 'ताला और सुरक्षा',
    shortDesc: 'Locks, key duplication, smart locks, CCTV, and doorbells.',
    subcategories: [
      'Lock repair',
      'Key duplication',
      'Smart lock installation',
      'Door alignment',
      'CCTV installation',
      'Video doorbell installation',
    ],
    keywords: /lock|key|cctv|doorbell|tala|chaabi|ताला|camera|security/i,
    requiresPoliceCheck: true,
    pilotActive: false,
  },
  {
    id: 'electronics-tech',
    phase: 3,
    nameEn: 'Electronics & Technology',
    nameHi: 'कंप्यूटर और टेक',
    shortDesc: 'Laptops, desktops, printers, Wi-Fi routers, and cabling.',
    subcategories: [
      'Laptop repair',
      'Desktop repair',
      'Printer repair',
      'Wi-Fi and router setup',
      'Software assistance',
      'Smart TV setup',
      'Home theatre installation',
      'Networking and cabling',
    ],
    keywords: /laptop|desktop|computer|printer|wifi|wi-fi|router|software|smart tv|theatre|network/i,
    pilotActive: false,
  },
  {
    id: 'installation-handyman',
    phase: 3,
    nameEn: 'Installation & Handyman',
    nameHi: 'इंस्टॉलेशन और हैंडीमैन',
    shortDesc: 'TV wall mounting, curtains, blinds, and solar maintenance.',
    subcategories: [
      'TV wall mounting',
      'Curtain and blind installation',
      'Furniture installation',
      'Appliance installation',
      'Solar panel maintenance',
      'General household fixing',
    ],
    keywords: /mount|curtain|blind|install|solar|drill|shelf|fixing|handyman/i,
    pilotActive: false,
  },
  // Phase 4
  {
    id: 'vehicle',
    phase: 4,
    nameEn: 'Vehicle Services',
    nameHi: 'वाहन सेवाएँ',
    shortDesc: 'Car and two-wheeler repair, battery, puncture, and roadside help.',
    subcategories: [
      'Car repair',
      'Two-wheeler repair',
      'Battery assistance',
      'Puncture repair',
      'Vehicle inspection',
      'Car washing and detailing',
      'Roadside assistance',
    ],
    keywords: /\bcar\b|bike|scooter|two-wheeler|puncture|battery|gaadi|गाड़ी|roadside|tyre|engine/i,
    pilotActive: false,
  },
  {
    id: 'laundry',
    phase: 4,
    nameEn: 'Laundry & Dry Cleaning',
    nameHi: 'लॉन्ड्री और ड्राई क्लीनिंग',
    shortDesc: 'Wash, fold, steam ironing, and garment dry cleaning.',
    subcategories: ['Laundry', 'Ironing', 'Dry cleaning'],
    keywords: /laundry|iron|dry clean|kapde|कपड़े|wash/i,
    pilotActive: false,
  },
  {
    id: 'gardening',
    phase: 4,
    nameEn: 'Gardening & Landscaping',
    nameHi: 'बागवानी',
    shortDesc: 'Garden upkeep, pruning, lawns, and outdoor landscaping.',
    subcategories: ['Gardening', 'Landscaping'],
    keywords: /garden|plant|lawn|landscap|tree|soil/i,
    pilotActive: false,
  },
  {
    id: 'shifting',
    phase: 4,
    nameEn: 'Home Shifting & Moving',
    nameHi: 'शिफ्टिंग और मूविंग',
    shortDesc: 'Local packing, moving, and heavy furniture relocation.',
    subcategories: ['Home shifting', 'Packing and moving', 'Furniture shifting'],
    keywords: /shift|packing|moving|movers|relocat/i,
    pilotActive: false,
  },
  {
    id: 'commercial',
    phase: 4,
    nameEn: 'Commercial Services',
    nameHi: 'दुकान और ऑफ़िस',
    shortDesc: 'Shop, office, electrical, plumbing, and equipment maintenance.',
    subcategories: [
      'Shop maintenance',
      'Office maintenance',
      'Commercial electrical repairs',
      'Commercial plumbing',
      'Business equipment maintenance',
      'General commercial handyman services',
    ],
    keywords: /shop|office|commercial|dukaan|store|warehouse|business/i,
    requiresLicense: true,
    pilotActive: false,
  },
];

export function getCategoryById(id: string): ServiceCategory | undefined {
  return SERVICE_CATEGORIES.find((c) => c.id === id);
}

const CATEGORY_KEY_MAP: Record<string, TranslationKey> = {
  plumbing: 'cat_plumbing',
  electrical: 'cat_electrical',
  'ac-cooling': 'cat_ac_cooling',
  'home-appliances': 'cat_home_appliances',
  carpentry: 'cat_carpentry',
  painting: 'cat_painting',
  'cleaning-pest': 'cat_cleaning_pest',
  civil: 'cat_civil',
  locksmith: 'cat_locksmith',
  'electronics-tech': 'cat_electronics_tech',
  'installation-handyman': 'cat_installation_handyman',
  vehicle: 'cat_vehicle',
  laundry: 'cat_laundry',
  gardening: 'cat_gardening',
  shifting: 'cat_shifting',
  commercial: 'cat_commercial',
};

export function getCategoryName(id: string, lang: string): string {
  const key = CATEGORY_KEY_MAP[id];
  if (key) return tr(lang, key);
  const cat = getCategoryById(id);
  if (!cat) return id;
  return lang === 'hi' ? cat.nameHi : cat.nameEn;
}
