import catPlumbingImg from '../assets/images/service_cat_plumbing_1798545006188.jpg';
import catElectricalImg from '../assets/images/service_cat_electrical_1798545006857.jpg';
import catAcCoolingImg from '../assets/images/service_cat_ac_cooling_1798545006607.jpg';
import catAppliancesImg from '../assets/images/service_cat_appliances_1798545006282.jpg';
import catCarpentryImg from '../assets/images/service_cat_carpentry_1798545024629.jpg';
import catPaintingImg from '../assets/images/service_cat_painting_1798545024675.jpg';
import catCleaningImg from '../assets/images/service_cat_cleaning_1798545027084.jpg';
import catCivilImg from '../assets/images/service_cat_civil_1798545025628.jpg';
import catLocksmithImg from '../assets/images/service_cat_locksmith_1798545041570.jpg';
import catElectronicsImg from '../assets/images/service_cat_electronics_1798545043026.jpg';
import catInstallationImg from '../assets/images/service_cat_installation_1798545042461.jpg';
import catVehicleImg from '../assets/images/service_cat_vehicle_1798545042766.jpg';
import catLaundryImg from '../assets/images/service_cat_laundry_1798545056762.jpg';
import catGardeningImg from '../assets/images/service_cat_gardening_1798545056212.jpg';
import catShiftingImg from '../assets/images/service_cat_shifting_1798545058636.jpg';
import catCommercialImg from '../assets/images/service_cat_commercial_1798545056920.jpg';
import { SERVICE_CATEGORIES } from './categories';

export type MediaSourceType = 'generated-photo' | 'curated-svg-illustration';

export interface ServiceMediaAsset {
  key: string;
  categoryId: string;
  subcategory?: string;
  imageUrl: string;
  altText: string;
  focalSubject: string;
  shortDescription: string;
  objectPosition: string;
  width: number;
  height: number;
  sourceType: MediaSourceType;
  license: string;
}

export function slugifySubtype(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function buildSubtypeKey(categoryId: string, subcategory: string): string {
  return `${categoryId}:${slugifySubtype(subcategory)}`;
}

const PHOTO_LICENSE = 'DURUSTO First-Party Generated Editorial Photography (no third-party watermark or stock restriction)';
const VECTOR_LICENSE = 'DURUSTO First-Party Original Vector Artwork (CC0 / text-free multilingual)';

export const CATEGORY_MEDIA_MAP: Record<string, ServiceMediaAsset> = {
  plumbing: {
    key: 'plumbing',
    categoryId: 'plumbing',
    imageUrl: catPlumbingImg,
    altText: 'Plumber tightening a chrome bathroom basin mixer tap with a wrench in warm natural light',
    focalSubject: 'Chrome basin mixer tap and wrench',
    shortDescription: 'Leaks, taps, pipes, drains, overhead tanks, and water motors.',
    objectPosition: '50% 35%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
  electrical: {
    key: 'electrical',
    categoryId: 'electrical',
    imageUrl: catElectricalImg,
    altText: 'Electrician wearing insulated gloves testing a modular wall switch next to an open circuit breaker panel',
    focalSubject: 'Electrician testing switchboard with multimeter',
    shortDescription: 'Switches, sockets, wiring, short circuits, MCB panels, and inverters.',
    objectPosition: '50% 25%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
  'ac-cooling': {
    key: 'ac-cooling',
    categoryId: 'ac-cooling',
    imageUrl: catAcCoolingImg,
    altText: 'Air conditioning technician inspecting a split AC indoor unit filter from a wooden step ladder',
    focalSubject: 'Split AC indoor unit servicing',
    shortDescription: 'AC servicing, cooling diagnostics, gas leak checks, and coolers.',
    objectPosition: '50% 30%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
  'home-appliances': {
    key: 'home-appliances',
    categoryId: 'home-appliances',
    imageUrl: catAppliancesImg,
    altText: 'Appliance technician inspecting a front-load washing machine door seal beneath a stainless steel water purifier',
    focalSubject: 'Washing machine and water purifier inspection',
    shortDescription: 'Washing machines, refrigerators, microwaves, RO purifiers, geysers, and TVs.',
    objectPosition: '50% 35%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
  carpentry: {
    key: 'carpentry',
    categoryId: 'carpentry',
    imageUrl: catCarpentryImg,
    altText: 'Carpenter adjusting solid teak wood wardrobe hinges with a screwdriver in a sunlit bedroom',
    focalSubject: 'Solid teak wardrobe hinge adjustment',
    shortDescription: 'Doors, windows, wardrobes, hinges, beds, and modular kitchens.',
    objectPosition: '50% 30%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
  painting: {
    key: 'painting',
    categoryId: 'painting',
    imageUrl: catPaintingImg,
    altText: 'Residential painter rolling muted sage-white paint smoothly on an interior living room wall',
    focalSubject: 'Interior wall roller painting',
    shortDescription: 'Interior and exterior paint, crack filling, seepage, and waterproofing.',
    objectPosition: '50% 25%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
  'cleaning-pest': {
    key: 'cleaning-pest',
    categoryId: 'cleaning-pest',
    imageUrl: catCleaningImg,
    altText: 'Home cleaning specialist wiping down a bright modern kitchen countertop and gas hob',
    focalSubject: 'Deep kitchen countertop cleaning',
    shortDescription: 'Deep home cleaning, kitchen/bath care, sofa, tank, and pest control.',
    objectPosition: '50% 35%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
  civil: {
    key: 'civil',
    categoryId: 'civil',
    imageUrl: catCivilImg,
    altText: 'Mason aligning neutral ceramic floor tiles with a spirit level and rubber mallet during renovation',
    focalSubject: 'Tile leveling during bathroom renovation',
    shortDescription: 'Tiling, flooring, plastering, grouting, waterproofing, and renovation.',
    objectPosition: '50% 35%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
  locksmith: {
    key: 'locksmith',
    categoryId: 'locksmith',
    imageUrl: catLocksmithImg,
    altText: 'Locksmith fitting a brushed steel smart mortise door lock on a teak apartment entrance door',
    focalSubject: 'Smart mortise lock installation',
    shortDescription: 'Door locks, key duplication, smart locks, CCTV, and video doorbells.',
    objectPosition: '50% 30%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
  'electronics-tech': {
    key: 'electronics-tech',
    categoryId: 'electronics-tech',
    imageUrl: catElectronicsImg,
    altText: 'Electronics technician diagnosing an open laptop and Wi-Fi router on an antistatic desk mat',
    focalSubject: 'Laptop and Wi-Fi router servicing',
    shortDescription: 'Laptops, desktops, printers, Wi-Fi routers, smart TVs, and cabling.',
    objectPosition: '50% 30%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
  'installation-handyman': {
    key: 'installation-handyman',
    categoryId: 'installation-handyman',
    imageUrl: catInstallationImg,
    altText: 'Handyman leveling and drilling a sturdy television wall mount bracket in a bright living room',
    focalSubject: 'TV wall mount installation with spirit level',
    shortDescription: 'TV wall mounting, curtains, blinds, furniture, and general fixing.',
    objectPosition: '50% 30%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
  vehicle: {
    key: 'vehicle',
    categoryId: 'vehicle',
    imageUrl: catVehicleImg,
    altText: 'Mechanic checking tire pressure and engine bay battery on a hatchback parked in a shaded driveway',
    focalSubject: 'Doorstep car inspection and battery check',
    shortDescription: 'Car and two-wheeler repair, battery, puncture, wash, and roadside help.',
    objectPosition: '50% 35%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
  laundry: {
    key: 'laundry',
    categoryId: 'laundry',
    imageUrl: catLaundryImg,
    altText: 'Garment care specialist steam-pressing a crisp white shirt beside neatly folded cotton laundry',
    focalSubject: 'Steam ironing and folded garments',
    shortDescription: 'Wash and fold, steam ironing, and delicate dry cleaning.',
    objectPosition: '50% 30%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
  gardening: {
    key: 'gardening',
    categoryId: 'gardening',
    imageUrl: catGardeningImg,
    altText: 'Gardener pruning leafy green plants in terracotta pots on a sunlit Indian apartment balcony',
    focalSubject: 'Balcony plant pruning and upkeep',
    shortDescription: 'Home garden care, pruning, soil upkeep, and outdoor landscaping.',
    objectPosition: '50% 35%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
  shifting: {
    key: 'shifting',
    categoryId: 'shifting',
    imageUrl: catShiftingImg,
    altText: 'Two movers sealing sturdy corrugated packing boxes carefully inside a sunlit living room',
    focalSubject: 'Organized household packing and box sealing',
    shortDescription: 'Local home shifting, careful packing, and heavy furniture moves.',
    objectPosition: '50% 25%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
  commercial: {
    key: 'commercial',
    categoryId: 'commercial',
    imageUrl: catCommercialImg,
    altText: 'Facility technician inspecting overhead lighting and air vents inside a sunlit modern boutique office',
    focalSubject: 'Commercial office maintenance inspection',
    shortDescription: 'Shop, office, commercial plumbing, electrical, and facility upkeep.',
    objectPosition: '50% 25%',
    width: 1200,
    height: 896,
    sourceType: 'generated-photo',
    license: PHOTO_LICENSE,
  },
};

const SUBTYPE_DESCRIPTIONS: Record<string, string> = {
  'plumbing:water-leakage': 'Fix dripping pipe joints, concealed wall seepage, and valve leaks.',
  'plumbing:tap-and-pipe-repair': 'Repair loose mixers, leaking cartridges, and cracked supply pipes.',
  'plumbing:drain-blockage': 'Clear clogged bathroom, sink, kitchen, and balcony drain traps.',
  'plumbing:bathroom-fittings': 'Fit or repair basins, jet sprays, angle valves, and towel hardware.',
  'plumbing:kitchen-fittings': 'Install sink traps, mixer faucets, and purifier water lines.',
  'plumbing:flush-and-shower-repair': 'Fix leaking cisterns, dual-flush plates, and low-flow showerheads.',
  'plumbing:water-tank-and-motor-repair': 'Repair float valves, tank inlets, and domestic water pump motors.',
  'plumbing:pipeline-related-problems': 'Inspect pressure drops, rusted risers, and layout pipe joints.',

  'electrical:switch-and-socket-repair': 'Replace burnt switches, loose 16A sockets, and regulator knobs.',
  'electrical:wiring-problems': 'Trace faulty concealed lines, open neutrals, and old insulation.',
  'electrical:short-circuits': 'Isolate tripping faults, sparking boards, and damaged appliances.',
  'electrical:fan-and-light-installation': 'Mount ceiling fans, exhaust fans, LED panels, and wall sconces.',
  'electrical:mcb-and-electrical-panel-issues': 'Repair tripping breakers, RCCBs, and distribution board load.',
  'electrical:inverter-and-battery-repair': 'Check backup wiring, battery terminals, and changeover switches.',
  'electrical:earthing-problems': 'Test grounding continuity and resolve mild shock or voltage leakage.',

  'ac-cooling:ac-servicing': 'Clean indoor filters, evaporator coils, and drain lines for steady cooling.',
  'ac-cooling:cooling-problems': 'Diagnose weak airflow, iced coils, or thermostat sensor faults.',
  'ac-cooling:ac-installation': 'Mount split or window AC units cleanly with proper wall brackets.',
  'ac-cooling:water-leakage': 'Stop indoor split AC dripping caused by blocked condensate trays.',
  'ac-cooling:gas-leakage-diagnosis': 'Pressure-test copper lines and joints before any refrigerant refill.',
  'ac-cooling:cooler-repair': 'Fix desert cooler motors, water pumps, fan blades, and cooling pads.',
  'ac-cooling:ventilation-problems': 'Improve exhaust airflow in kitchens, bathrooms, and closed rooms.',

  'home-appliances:washing-machine-repair': 'Fix drainage faults, door locks, spin noise, and control errors.',
  'home-appliances:refrigerator-repair': 'Resolve poor cooling, gasket leaks, defrost issues, and compressor noise.',
  'home-appliances:microwave-and-oven-repair': 'Service heating elements, door switches, turntables, and touch panels.',
  'home-appliances:dishwasher-repair': 'Fix spray arms, inlet valves, detergent doors, and drainage pumps.',
  'home-appliances:ro-and-water-purifier-repair': 'Replace filters, UV lamps, membranes, and check TDS flow.',
  'home-appliances:geyser-repair': 'Fix slow heating, thermostat cut-offs, and pressure valve drips.',
  'home-appliances:mixer-and-grinder-repair': 'Repair couplers, carbon brushes, switches, and jar leaks.',
  'home-appliances:television-repair': 'Diagnose display lines, backlight faults, power boards, and audio.',

  'carpentry:door-and-window-repair': 'Plane sticking doors, align frames, and replace damaged latches.',
  'carpentry:furniture-assembly': 'Assemble flat-pack beds, study desks, bookshelves, and cabinets.',
  'carpentry:bed-table-and-chair-repair': 'Tighten loose joints, slats, legs, and wobbling table frames.',
  'carpentry:wardrobe-and-cupboard-repair': 'Fix sliding tracks, soft-close hinges, handles, and drawer channels.',
  'carpentry:modular-kitchen-work': 'Adjust cabinet shutters, basket channels, and laminate trims.',
  'carpentry:lock-and-hinge-repair': 'Replace rusted butt hinges, tower bolts, and wooden mortise latches.',

  'painting:interior-painting': 'Smooth matte, emulsion, or touch-up coats for walls and ceilings.',
  'painting:exterior-painting': 'Weather-resistant exterior coatings for balconies, gates, and facades.',
  'painting:wall-cracks': 'Fill hairline and plaster cracks cleanly with putty and primer.',
  'painting:waterproofing': 'Apply moisture-barrier coatings on walls, roofs, and wet-area surfaces.',
  'painting:dampness-and-seepage': 'Treat bubbling paint, efflorescence patches, and capillary dampness.',
  'painting:wallpaper': 'Hang, align, or remove decorative textured wallpapers seamlessly.',
  'painting:false-ceiling': 'Finish gypsum and POP ceiling patches, coves, and surface coats.',

  'cleaning-pest:deep-home-cleaning': 'Full-home scrubbing, dusting, degreasing, and floor sanitization.',
  'cleaning-pest:bathroom-and-kitchen-cleaning': 'Descale bathroom tiles, glass partitions, chimneys, and counters.',
  'cleaning-pest:sofa-and-carpet-cleaning': 'Shampoo and vacuum upholstery, cushions, and area rugs.',
  'cleaning-pest:water-tank-cleaning': 'Mechanized scrubbing and disinfection of overhead and sump tanks.',
  'cleaning-pest:cockroach-control': 'Targeted gel baiting and safe crack treatments for kitchens.',
  'cleaning-pest:mosquito-control': 'Indoor/balcony barrier sprays and breeding-spot inspection.',
  'cleaning-pest:termite-control': 'Drill-fill wood protection and anti-termite perimeter barriers.',
  'cleaning-pest:rodent-control': 'Entry-point sealing and safe bait placement for homes and stores.',

  'civil:tile-installation-and-repair': 'Replace cracked tiles or lay new ceramic and vitrified flooring.',
  'civil:flooring': 'Repair granite, marble, vinyl, or wooden floor levelling issues.',
  'civil:plastering-and-brickwork': 'Patch damaged masonry, lintels, compound walls, and wet plaster.',
  'civil:bathroom-renovation': 'Planned wet-area retiling, slope correction, and fixture remodelling.',
  'civil:kitchen-renovation': 'Countertop replacement, backsplash tiling, and utility layout changes.',
  'civil:grouting': 'Clean and refill darkened tile joints with waterproof epoxy grout.',
  'civil:waterproofing': 'Terrace, sunken slab, and structural concrete membrane sealing.',
  'civil:false-ceiling-work': 'Build new gypsum frames, light cutouts, and acoustic ceilings.',

  'locksmith:lock-repair': 'Free jammed cylinders, replace worn mortise bodies, and align strikes.',
  'locksmith:key-duplication': 'Cut spare brass, dimple, and cupboard keys accurately on request.',
  'locksmith:smart-lock-installation': 'Fit fingerprint, PIN, and keypad mortise locks on entrance doors.',
  'locksmith:door-alignment': 'Fix sagging main doors so latches close smoothly without force.',
  'locksmith:cctv-installation': 'Mount indoor/outdoor security cameras with tidy power and DVR routing.',
  'locksmith:video-doorbell-installation': 'Wire and pair smart camera doorbells with indoor chime units.',

  'electronics-tech:laptop-repair': 'Troubleshoot batteries, keyboards, screens, SSD upgrades, and fans.',
  'electronics-tech:desktop-repair': 'Fix power supplies, RAM, motherboards, and cabinet cooling.',
  'electronics-tech:printer-repair': 'Clear paper jams, clean printheads, and fix scanner connectivity.',
  'electronics-tech:wi-fi-and-router-setup': 'Configure dual-band routers, mesh nodes, and eliminate dead zones.',
  'electronics-tech:software-assistance': 'Help with OS updates, backups, email setup, and malware checks.',
  'electronics-tech:smart-tv-setup': 'Connect Wi-Fi, soundbars, streaming apps, and screen calibration.',
  'electronics-tech:home-theatre-installation': 'Place surround speakers, AV receivers, and hide audio cabling.',
  'electronics-tech:networking-and-cabling': 'Run tidy LAN ports, patch panels, and office ethernet terminations.',

  'installation-handyman:tv-wall-mounting': 'Anchor fixed or swivel brackets safely on brick, wood, or concrete.',
  'installation-handyman:curtain-and-blind-installation': 'Drill rods, tracks, roman blinds, and balcony roller screens.',
  'installation-handyman:furniture-installation': 'Install wall shelves, mirrors, coat racks, and framed artwork.',
  'installation-handyman:appliance-installation': 'Set up chimneys, hobs, water purifiers, and wall-mounted heaters.',
  'installation-handyman:solar-panel-maintenance': 'Clean rooftop solar panels and inspect mounting clamps and wiring.',
  'installation-handyman:general-household-fixing': 'Everyday drilling, silicon sealing, casters, and quick home fixes.',

  'vehicle:car-repair': 'Doorstep checks for belts, coolant, brakes, wipers, and warning lights.',
  'vehicle:two-wheeler-repair': 'Scooter and bike tuning, chain tension, cables, and spark plugs.',
  'vehicle:battery-assistance': 'Jump-start weak batteries, test charging voltage, and swap terminals.',
  'vehicle:puncture-repair': 'Tubeless plug fixes, valve stems, and spare tire swaps on site.',
  'vehicle:vehicle-inspection': 'Pre-trip or used-vehicle checklist covering fluids, tires, and lights.',
  'vehicle:car-washing-and-detailing': 'Exterior foam wash, interior vacuuming, and trim care.',
  'vehicle:roadside-assistance': 'Prompt local help when a car or scooter stops unexpectedly.',

  'laundry:laundry': 'Everyday wash, hygienic drying, and neat folding by weight.',
  'laundry:ironing': 'Crisp steam pressing for office shirts, kurtas, linens, and sarees.',
  'laundry:dry-cleaning': 'Gentle solvent care for suits, silks, woollens, and heavy curtains.',

  'gardening:gardening': 'Pruning, potting, soil turning, and seasonal balcony plant care.',
  'gardening:landscaping': 'Terrace planters, lawn upkeep, pebble paths, and green makeovers.',

  'shifting:home-shifting': 'Local apartment relocation with loading, transit, and unloading.',
  'shifting:packing-and-moving': 'Bubble-wrap fragile items, box labelling, and careful stacking.',
  'shifting:furniture-shifting': 'Dismantle, pad, move, and reassemble heavy beds and wardrobes.',

  'commercial:shop-maintenance': 'Keep retail shutters, display lights, and storefronts dependable.',
  'commercial:office-maintenance': 'Routine upkeep for workstations, pantry fixtures, and meeting rooms.',
  'commercial:commercial-electrical-repairs': 'Three-phase panels, heavy sockets, and emergency exit lighting.',
  'commercial:commercial-plumbing': 'High-usage restroom valves, pantry lines, and main drain service.',
  'commercial:business-equipment-maintenance': 'Preventive care for POS units, scanners, chillers, and fixtures.',
  'commercial:general-commercial-handyman-services': 'Signage mounting, partition fixes, door closers, and quick repairs.',
};

export const SUBTYPE_MEDIA_MAP: Record<string, ServiceMediaAsset> = {};

for (const cat of SERVICE_CATEGORIES) {
  for (const sub of cat.subcategories) {
    const slug = slugifySubtype(sub);
    const key = `${cat.id}:${slug}`;
    SUBTYPE_MEDIA_MAP[key] = {
      key,
      categoryId: cat.id,
      subcategory: sub,
      imageUrl: `/images/subtypes/${cat.id}/${slug}.svg`,
      altText: `${sub} — ${cat.nameEn} service illustration`,
      focalSubject: sub,
      shortDescription: SUBTYPE_DESCRIPTIONS[key] || `${sub} under ${cat.nameEn}.`,
      objectPosition: '50% 50%',
      width: 480,
      height: 360,
      sourceType: 'curated-svg-illustration',
      license: VECTOR_LICENSE,
    };
  }
}

export function getCategoryMedia(categoryId: string): ServiceMediaAsset | undefined {
  return CATEGORY_MEDIA_MAP[categoryId];
}

export function getSubtypeMedia(categoryId: string, subcategory: string): ServiceMediaAsset | undefined {
  return SUBTYPE_MEDIA_MAP[buildSubtypeKey(categoryId, subcategory)];
}

export function getTaxonomyMediaSummary() {
  const categories = SERVICE_CATEGORIES.length;
  const subcategories = SERVICE_CATEGORIES.reduce((sum, c) => sum + c.subcategories.length, 0);
  const categoryAssets = Object.values(CATEGORY_MEDIA_MAP);
  const subtypeAssets = Object.values(SUBTYPE_MEDIA_MAP);
  return {
    categories,
    subcategories,
    categoryAssetsCount: categoryAssets.length,
    subtypeAssetsCount: subtypeAssets.length,
    generatedPhotoCount: categoryAssets.filter((a) => a.sourceType === 'generated-photo').length,
    vectorIllustrationCount: subtypeAssets.filter((a) => a.sourceType === 'curated-svg-illustration').length,
  };
}
