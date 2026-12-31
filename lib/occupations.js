'use strict';
/* TrustFix occupations: the owner's approved list, 150 occupations in 13
   sections, in his exact Arabic/English names and numbering. The same list
   feeds technician registration and customer search. TRADE_ALIASES maps
   every earlier slug to the nearest approved occupation so existing
   technicians keep a valid trade. */
const OCCUPATION_CATEGORIES = [
 {
  "en": "Plumbing, Drainage & Water",
  "ar": "السباكة والصرف والمياه",
  "items": [
   {
    "n": 1,
    "slug": "plumber",
    "en": "Plumber",
    "ar": "سباك"
   },
   {
    "n": 2,
    "slug": "drain-cleaning-technician",
    "en": "Drain Cleaning Technician",
    "ar": "فني تسليك مجاري"
   },
   {
    "n": 3,
    "slug": "water-leak-detection-technician",
    "en": "Water Leak Detection Technician",
    "ar": "فني كشف تسربات المياه"
   },
   {
    "n": 4,
    "slug": "sanitary-ware-installer",
    "en": "Sanitary Ware Installer",
    "ar": "فني تركيب أدوات صحية"
   },
   {
    "n": 5,
    "slug": "water-heater-technician",
    "en": "Water Heater Technician",
    "ar": "فني سخانات مياه"
   },
   {
    "n": 6,
    "slug": "water-pump-technician",
    "en": "Water Pump Technician",
    "ar": "فني مضخات ومواتير مياه"
   },
   {
    "n": 7,
    "slug": "water-filter-technician",
    "en": "Water Filter Technician",
    "ar": "فني فلاتر وتحلية مياه"
   },
   {
    "n": 8,
    "slug": "water-tank-technician",
    "en": "Water Tank Technician",
    "ar": "فني خزانات مياه"
   },
   {
    "n": 9,
    "slug": "water-tank-cleaner",
    "en": "Water Tank Cleaner",
    "ar": "عامل تنظيف خزانات"
   },
   {
    "n": 10,
    "slug": "well-technician",
    "en": "Well Technician",
    "ar": "فني آبار مياه"
   }
  ]
 },
 {
  "en": "Electricity & Energy",
  "ar": "الكهرباء والطاقة",
  "items": [
   {
    "n": 11,
    "slug": "residential-electrician",
    "en": "Residential Electrician",
    "ar": "كهربائي منازل"
   },
   {
    "n": 12,
    "slug": "industrial-electrician",
    "en": "Industrial Electrician",
    "ar": "كهربائي صناعي"
   },
   {
    "n": 13,
    "slug": "electrical-panel-technician",
    "en": "Electrical Panel Technician",
    "ar": "فني لوحات كهربائية"
   },
   {
    "n": 14,
    "slug": "lighting-installer",
    "en": "Lighting Installer",
    "ar": "فني تركيب إضاءة"
   },
   {
    "n": 15,
    "slug": "generator-technician",
    "en": "Generator Technician",
    "ar": "فني مولدات كهربائية"
   },
   {
    "n": 16,
    "slug": "solar-panel-technician",
    "en": "Solar Panel Technician",
    "ar": "فني طاقة شمسية"
   },
   {
    "n": 17,
    "slug": "ups-and-inverter-technician",
    "en": "UPS and Inverter Technician",
    "ar": "فني بطاريات ومحولات الطاقة"
   },
   {
    "n": 18,
    "slug": "motor-rewinding-technician",
    "en": "Motor Rewinding Technician",
    "ar": "فني لف محركات"
   },
   {
    "n": 19,
    "slug": "ev-charger-installer",
    "en": "EV Charger Installer",
    "ar": "فني شواحن السيارات الكهربائية"
   },
   {
    "n": 20,
    "slug": "earthing-and-lightning-protection-technician",
    "en": "Earthing and Lightning Protection Technician",
    "ar": "فني تأريض ومانعات صواعق"
   }
  ]
 },
 {
  "en": "Air Conditioning, Refrigeration & Gas",
  "ar": "التكييف والتبريد والغاز",
  "items": [
   {
    "n": 21,
    "slug": "air-conditioning-technician",
    "en": "Air Conditioning Technician",
    "ar": "فني تكييف"
   },
   {
    "n": 22,
    "slug": "hvac-technician",
    "en": "HVAC Technician",
    "ar": "فني تكييف مركزي"
   },
   {
    "n": 23,
    "slug": "duct-installer",
    "en": "Duct Installer",
    "ar": "فني مجاري الهواء"
   },
   {
    "n": 24,
    "slug": "duct-cleaner",
    "en": "Duct Cleaner",
    "ar": "فني تنظيف مجاري التكييف"
   },
   {
    "n": 25,
    "slug": "refrigerator-and-freezer-technician",
    "en": "Refrigerator and Freezer Technician",
    "ar": "فني ثلاجات ومجمدات"
   },
   {
    "n": 26,
    "slug": "cold-room-technician",
    "en": "Cold Room Technician",
    "ar": "فني غرف تبريد"
   },
   {
    "n": 27,
    "slug": "heating-and-boiler-technician",
    "en": "Heating and Boiler Technician",
    "ar": "فني تدفئة وغلايات"
   },
   {
    "n": 28,
    "slug": "ventilation-fan-technician",
    "en": "Ventilation Fan Technician",
    "ar": "فني شفاطات ومراوح تهوية"
   },
   {
    "n": 29,
    "slug": "gas-fitter",
    "en": "Gas Fitter",
    "ar": "فني تمديدات غاز"
   },
   {
    "n": 30,
    "slug": "fireplace-and-heater-technician",
    "en": "Fireplace and Heater Technician",
    "ar": "فني مدافئ"
   }
  ]
 },
 {
  "en": "Home Appliances",
  "ar": "الأجهزة المنزلية",
  "items": [
   {
    "n": 31,
    "slug": "washing-machine-technician",
    "en": "Washing Machine Technician",
    "ar": "فني غسالات ملابس"
   },
   {
    "n": 32,
    "slug": "dryer-technician",
    "en": "Dryer Technician",
    "ar": "فني مجففات ملابس"
   },
   {
    "n": 33,
    "slug": "dishwasher-technician",
    "en": "Dishwasher Technician",
    "ar": "فني غسالات أطباق"
   },
   {
    "n": 34,
    "slug": "oven-and-cooker-technician",
    "en": "Oven and Cooker Technician",
    "ar": "فني أفران وبوتاجازات"
   },
   {
    "n": 35,
    "slug": "microwave-technician",
    "en": "Microwave Technician",
    "ar": "فني ميكروويف"
   },
   {
    "n": 36,
    "slug": "small-appliance-repairer",
    "en": "Small Appliance Repairer",
    "ar": "فني أجهزة منزلية صغيرة"
   },
   {
    "n": 37,
    "slug": "vacuum-cleaner-repairer",
    "en": "Vacuum Cleaner Repairer",
    "ar": "فني مكانس كهربائية"
   },
   {
    "n": 38,
    "slug": "coffee-machine-technician",
    "en": "Coffee Machine Technician",
    "ar": "فني ماكينات قهوة"
   },
   {
    "n": 39,
    "slug": "sewing-machine-mechanic",
    "en": "Sewing Machine Mechanic",
    "ar": "فني ماكينات خياطة"
   },
   {
    "n": 40,
    "slug": "fitness-equipment-technician",
    "en": "Fitness Equipment Technician",
    "ar": "فني أجهزة رياضية"
   }
  ]
 },
 {
  "en": "Electronics, Security & Smart Systems",
  "ar": "الإلكترونيات والأمن والأنظمة الذكية",
  "items": [
   {
    "n": 41,
    "slug": "tv-repair-technician",
    "en": "TV Repair Technician",
    "ar": "فني تلفزيونات وشاشات"
   },
   {
    "n": 42,
    "slug": "satellite-dish-installer",
    "en": "Satellite Dish Installer",
    "ar": "فني أطباق استقبال"
   },
   {
    "n": 43,
    "slug": "cctv-technician",
    "en": "CCTV Technician",
    "ar": "فني كاميرات مراقبة"
   },
   {
    "n": 44,
    "slug": "alarm-system-technician",
    "en": "Alarm System Technician",
    "ar": "فني أنظمة إنذار"
   },
   {
    "n": 45,
    "slug": "fire-protection-technician",
    "en": "Fire Protection Technician",
    "ar": "فني إنذار وإطفاء الحريق"
   },
   {
    "n": 46,
    "slug": "intercom-and-access-control-technician",
    "en": "Intercom and Access Control Technician",
    "ar": "فني إنتركم وتحكم بالدخول"
   },
   {
    "n": 47,
    "slug": "smart-home-installer",
    "en": "Smart Home Installer",
    "ar": "فني منازل ذكية"
   },
   {
    "n": 48,
    "slug": "network-technician",
    "en": "Network Technician",
    "ar": "فني شبكات وإنترنت"
   },
   {
    "n": 49,
    "slug": "mobile-phone-repair-technician",
    "en": "Mobile Phone Repair Technician",
    "ar": "فني هواتف محمولة"
   },
   {
    "n": 50,
    "slug": "computer-repair-technician",
    "en": "Computer Repair Technician",
    "ar": "فني حاسب آلي"
   },
   {
    "n": 51,
    "slug": "printer-technician",
    "en": "Printer Technician",
    "ar": "فني طابعات"
   },
   {
    "n": 52,
    "slug": "audio-and-home-theater-installer",
    "en": "Audio and Home Theater Installer",
    "ar": "فني أنظمة صوت وسينما منزلية"
   }
  ]
 },
 {
  "en": "Building & Structural Work",
  "ar": "البناء والهيكل الإنشائي",
  "items": [
   {
    "n": 53,
    "slug": "building-contractor",
    "en": "Building Contractor",
    "ar": "مقاول بناء"
   },
   {
    "n": 54,
    "slug": "mason",
    "en": "Mason",
    "ar": "بنّاء"
   },
   {
    "n": 55,
    "slug": "formwork-carpenter",
    "en": "Formwork Carpenter",
    "ar": "نجار مسلح"
   },
   {
    "n": 56,
    "slug": "steel-fixer",
    "en": "Steel Fixer",
    "ar": "حداد مسلح"
   },
   {
    "n": 57,
    "slug": "concrete-worker",
    "en": "Concrete Worker",
    "ar": "عامل خرسانة"
   },
   {
    "n": 58,
    "slug": "plasterer",
    "en": "Plasterer",
    "ar": "عامل محارة ولياسة"
   },
   {
    "n": 59,
    "slug": "demolition-worker",
    "en": "Demolition Worker",
    "ar": "عامل هدم"
   },
   {
    "n": 60,
    "slug": "excavation-worker",
    "en": "Excavation Worker",
    "ar": "عامل حفر وردم"
   },
   {
    "n": 61,
    "slug": "scaffolder",
    "en": "Scaffolder",
    "ar": "فني سقالات"
   },
   {
    "n": 62,
    "slug": "waterproofing-technician",
    "en": "Waterproofing Technician",
    "ar": "فني عزل مائي"
   },
   {
    "n": 63,
    "slug": "insulation-installer",
    "en": "Insulation Installer",
    "ar": "فني عزل حراري وصوتي"
   },
   {
    "n": 64,
    "slug": "building-restoration-specialist",
    "en": "Building Restoration Specialist",
    "ar": "فني ترميم مبانٍ"
   },
   {
    "n": 65,
    "slug": "concrete-cutting-and-drilling-technician",
    "en": "Concrete Cutting and Drilling Technician",
    "ar": "فني قص وتخريم الخرسانة"
   },
   {
    "n": 66,
    "slug": "roofer",
    "en": "Roofer",
    "ar": "عامل أسقف وقرميد"
   },
   {
    "n": 67,
    "slug": "land-surveyor",
    "en": "Land Surveyor",
    "ar": "مساح"
   }
  ]
 },
 {
  "en": "Finishing & Decor",
  "ar": "التشطيبات والديكور",
  "items": [
   {
    "n": 68,
    "slug": "painter",
    "en": "Painter",
    "ar": "نقاش ودهان"
   },
   {
    "n": 69,
    "slug": "wallpaper-installer",
    "en": "Wallpaper Installer",
    "ar": "فني ورق حائط"
   },
   {
    "n": 70,
    "slug": "tiler",
    "en": "Tiler",
    "ar": "مبلط سيراميك وبورسلين"
   },
   {
    "n": 71,
    "slug": "marble-and-granite-installer",
    "en": "Marble and Granite Installer",
    "ar": "فني رخام وجرانيت"
   },
   {
    "n": 72,
    "slug": "marble-polisher",
    "en": "Marble Polisher",
    "ar": "فني جلي وتلميع الرخام"
   },
   {
    "n": 73,
    "slug": "flooring-installer",
    "en": "Flooring Installer",
    "ar": "فني أرضيات خشبية وباركيه"
   },
   {
    "n": 74,
    "slug": "epoxy-flooring-technician",
    "en": "Epoxy Flooring Technician",
    "ar": "فني أرضيات إيبوكسي"
   },
   {
    "n": 75,
    "slug": "carpet-fitter",
    "en": "Carpet Fitter",
    "ar": "فني موكيت وسجاد"
   },
   {
    "n": 76,
    "slug": "gypsum-decorator",
    "en": "Gypsum Decorator",
    "ar": "فني جبس وديكور"
   },
   {
    "n": 77,
    "slug": "drywall-and-ceiling-installer",
    "en": "Drywall and Ceiling Installer",
    "ar": "فني جبس بورد وأسقف معلقة"
   },
   {
    "n": 78,
    "slug": "interior-decorator",
    "en": "Interior Decorator",
    "ar": "منسق ديكور داخلي"
   },
   {
    "n": 79,
    "slug": "curtain-and-blind-installer",
    "en": "Curtain and Blind Installer",
    "ar": "فني ستائر"
   }
  ]
 },
 {
  "en": "Carpentry & Furniture",
  "ar": "النجارة والأثاث",
  "items": [
   {
    "n": 80,
    "slug": "joiner",
    "en": "Joiner",
    "ar": "نجار أبواب وشبابيك"
   },
   {
    "n": 81,
    "slug": "furniture-carpenter",
    "en": "Furniture Carpenter",
    "ar": "نجار أثاث"
   },
   {
    "n": 82,
    "slug": "kitchen-installer",
    "en": "Kitchen Installer",
    "ar": "فني تركيب مطابخ"
   },
   {
    "n": 83,
    "slug": "furniture-assembler",
    "en": "Furniture Assembler",
    "ar": "فني فك وتركيب أثاث"
   },
   {
    "n": 84,
    "slug": "upholsterer",
    "en": "Upholsterer",
    "ar": "منجد"
   },
   {
    "n": 85,
    "slug": "wood-finisher",
    "en": "Wood Finisher",
    "ar": "فني دهان أخشاب"
   },
   {
    "n": 86,
    "slug": "locksmith",
    "en": "Locksmith",
    "ar": "فني أقفال ومفاتيح"
   }
  ]
 },
 {
  "en": "Metals, Glass & Facades",
  "ar": "المعادن والزجاج والواجهات",
  "items": [
   {
    "n": 87,
    "slug": "blacksmith",
    "en": "Blacksmith",
    "ar": "حداد"
   },
   {
    "n": 88,
    "slug": "welder",
    "en": "Welder",
    "ar": "لحام"
   },
   {
    "n": 89,
    "slug": "aluminum-fabricator",
    "en": "Aluminum Fabricator",
    "ar": "فني ألوميتال"
   },
   {
    "n": 90,
    "slug": "glazier",
    "en": "Glazier",
    "ar": "فني زجاج ومرايا"
   },
   {
    "n": 91,
    "slug": "curtain-wall-installer",
    "en": "Curtain Wall Installer",
    "ar": "فني واجهات زجاجية"
   },
   {
    "n": 92,
    "slug": "cladding-installer",
    "en": "Cladding Installer",
    "ar": "فني تكسية واجهات"
   },
   {
    "n": 93,
    "slug": "stone-facade-installer",
    "en": "Stone Facade Installer",
    "ar": "فني واجهات حجرية"
   },
   {
    "n": 94,
    "slug": "facade-cleaner",
    "en": "Facade Cleaner",
    "ar": "عامل تنظيف واجهات"
   },
   {
    "n": 95,
    "slug": "sign-installer",
    "en": "Sign Installer",
    "ar": "فني لافتات وإعلانات"
   },
   {
    "n": 96,
    "slug": "automatic-and-garage-door-technician",
    "en": "Automatic and Garage Door Technician",
    "ar": "فني أبواب أوتوماتيكية وجراجات"
   },
   {
    "n": 97,
    "slug": "canopy-and-pergola-installer",
    "en": "Canopy and Pergola Installer",
    "ar": "فني مظلات وبرجولات"
   },
   {
    "n": 98,
    "slug": "elevator-technician",
    "en": "Elevator Technician",
    "ar": "فني مصاعد"
   },
   {
    "n": 99,
    "slug": "escalator-technician",
    "en": "Escalator Technician",
    "ar": "فني سلالم متحركة"
   }
  ]
 },
 {
  "en": "Cars & Vehicles",
  "ar": "السيارات والمركبات",
  "items": [
   {
    "n": 100,
    "slug": "auto-mechanic",
    "en": "Auto Mechanic",
    "ar": "ميكانيكي سيارات"
   },
   {
    "n": 101,
    "slug": "auto-electrician",
    "en": "Auto Electrician",
    "ar": "كهربائي سيارات"
   },
   {
    "n": 102,
    "slug": "vehicle-diagnostic-technician",
    "en": "Vehicle Diagnostic Technician",
    "ar": "فني برمجة وفحص سيارات"
   },
   {
    "n": 103,
    "slug": "auto-ac-technician",
    "en": "Auto AC Technician",
    "ar": "فني تكييف سيارات"
   },
   {
    "n": 104,
    "slug": "auto-body-repairer",
    "en": "Auto Body Repairer",
    "ar": "سمكري سيارات"
   },
   {
    "n": 105,
    "slug": "automotive-painter",
    "en": "Automotive Painter",
    "ar": "دهان سيارات"
   },
   {
    "n": 106,
    "slug": "tire-technician",
    "en": "Tire Technician",
    "ar": "فني إطارات"
   },
   {
    "n": 107,
    "slug": "wheel-alignment-technician",
    "en": "Wheel Alignment Technician",
    "ar": "فني ضبط زوايا وترصيص"
   },
   {
    "n": 108,
    "slug": "brake-and-suspension-technician",
    "en": "Brake and Suspension Technician",
    "ar": "فني فرامل وعفشة"
   },
   {
    "n": 109,
    "slug": "transmission-technician",
    "en": "Transmission Technician",
    "ar": "فني ناقل الحركة"
   },
   {
    "n": 110,
    "slug": "radiator-technician",
    "en": "Radiator Technician",
    "ar": "فني رادياتير"
   },
   {
    "n": 111,
    "slug": "exhaust-technician",
    "en": "Exhaust Technician",
    "ar": "فني عادم"
   },
   {
    "n": 112,
    "slug": "auto-glass-technician",
    "en": "Auto Glass Technician",
    "ar": "فني زجاج سيارات"
   },
   {
    "n": 113,
    "slug": "auto-upholsterer",
    "en": "Auto Upholsterer",
    "ar": "فني فرش سيارات"
   },
   {
    "n": 114,
    "slug": "battery-and-oil-service-technician",
    "en": "Battery and Oil Service Technician",
    "ar": "فني بطاريات وزيوت"
   },
   {
    "n": 115,
    "slug": "hybrid-and-ev-technician",
    "en": "Hybrid and EV Technician",
    "ar": "فني سيارات كهربائية وهجينة"
   },
   {
    "n": 116,
    "slug": "car-detailer",
    "en": "Car Detailer",
    "ar": "عامل غسيل وتلميع سيارات"
   },
   {
    "n": 117,
    "slug": "tow-truck-operator",
    "en": "Tow Truck Operator",
    "ar": "سائق ونش إنقاذ"
   },
   {
    "n": 118,
    "slug": "motorcycle-mechanic",
    "en": "Motorcycle Mechanic",
    "ar": "ميكانيكي دراجات نارية"
   },
   {
    "n": 119,
    "slug": "bicycle-mechanic",
    "en": "Bicycle Mechanic",
    "ar": "فني دراجات هوائية"
   },
   {
    "n": 120,
    "slug": "heavy-equipment-mechanic",
    "en": "Heavy Equipment Mechanic",
    "ar": "ميكانيكي معدات ثقيلة"
   },
   {
    "n": 121,
    "slug": "marine-mechanic",
    "en": "Marine Mechanic",
    "ar": "ميكانيكي قوارب"
   }
  ]
 },
 {
  "en": "Cleaning & Services",
  "ar": "النظافة والخدمات",
  "items": [
   {
    "n": 122,
    "slug": "house-cleaner",
    "en": "House Cleaner",
    "ar": "عامل نظافة منازل"
   },
   {
    "n": 123,
    "slug": "janitor",
    "en": "Janitor",
    "ar": "عامل نظافة مكاتب ومبانٍ"
   },
   {
    "n": 124,
    "slug": "post-construction-cleaner",
    "en": "Post-Construction Cleaner",
    "ar": "عامل تنظيف ما بعد البناء"
   },
   {
    "n": 125,
    "slug": "carpet-cleaner",
    "en": "Carpet Cleaner",
    "ar": "عامل تنظيف سجاد"
   },
   {
    "n": 126,
    "slug": "upholstery-cleaner",
    "en": "Upholstery Cleaner",
    "ar": "عامل تنظيف كنب ومفروشات"
   },
   {
    "n": 127,
    "slug": "window-cleaner",
    "en": "Window Cleaner",
    "ar": "عامل تنظيف نوافذ"
   },
   {
    "n": 128,
    "slug": "solar-panel-cleaner",
    "en": "Solar Panel Cleaner",
    "ar": "عامل تنظيف ألواح شمسية"
   },
   {
    "n": 129,
    "slug": "kitchen-exhaust-cleaner",
    "en": "Kitchen Exhaust Cleaner",
    "ar": "فني تنظيف مداخن المطابخ"
   },
   {
    "n": 130,
    "slug": "pest-control-technician",
    "en": "Pest Control Technician",
    "ar": "فني مكافحة حشرات وقوارض"
   },
   {
    "n": 131,
    "slug": "disinfection-technician",
    "en": "Disinfection Technician",
    "ar": "فني تعقيم وتطهير"
   },
   {
    "n": 132,
    "slug": "laundry-and-ironing-worker",
    "en": "Laundry and Ironing Worker",
    "ar": "عامل غسيل وكي"
   },
   {
    "n": 133,
    "slug": "waste-removal-worker",
    "en": "Waste Removal Worker",
    "ar": "عامل رفع مخلفات"
   },
   {
    "n": 134,
    "slug": "mover",
    "en": "Mover",
    "ar": "عامل نقل أثاث"
   }
  ]
 },
 {
  "en": "Gardens, Pools & Outdoors",
  "ar": "الحدائق وحمامات السباحة والخارج",
  "items": [
   {
    "n": 135,
    "slug": "gardener",
    "en": "Gardener",
    "ar": "بستاني"
   },
   {
    "n": 136,
    "slug": "landscaper",
    "en": "Landscaper",
    "ar": "منسق حدائق"
   },
   {
    "n": 137,
    "slug": "tree-surgeon",
    "en": "Tree Surgeon",
    "ar": "فني تقليم وقطع أشجار"
   },
   {
    "n": 138,
    "slug": "irrigation-technician",
    "en": "Irrigation Technician",
    "ar": "فني شبكات ري"
   },
   {
    "n": 139,
    "slug": "artificial-turf-installer",
    "en": "Artificial Turf Installer",
    "ar": "فني عشب صناعي"
   },
   {
    "n": 140,
    "slug": "fountain-technician",
    "en": "Fountain Technician",
    "ar": "فني نوافير وشلالات"
   },
   {
    "n": 141,
    "slug": "pool-builder",
    "en": "Pool Builder",
    "ar": "فني إنشاء حمامات سباحة"
   },
   {
    "n": 142,
    "slug": "pool-cleaner",
    "en": "Pool Cleaner",
    "ar": "عامل تنظيف وصيانة المسابح"
   },
   {
    "n": 143,
    "slug": "sauna-and-jacuzzi-technician",
    "en": "Sauna and Jacuzzi Technician",
    "ar": "فني ساونا وجاكوزي"
   },
   {
    "n": 144,
    "slug": "fence-and-gate-installer",
    "en": "Fence and Gate Installer",
    "ar": "فني أسوار وبوابات"
   },
   {
    "n": 145,
    "slug": "paving-installer",
    "en": "Paving Installer",
    "ar": "فني رصف وإنترلوك"
   }
  ]
 },
 {
  "en": "Miscellaneous Crafts",
  "ar": "حرف متنوعة",
  "items": [
   {
    "n": 146,
    "slug": "handyman",
    "en": "Handyman",
    "ar": "عامل صيانة عامة"
   },
   {
    "n": 147,
    "slug": "cobbler",
    "en": "Cobbler",
    "ar": "إسكافي"
   },
   {
    "n": 148,
    "slug": "tailor",
    "en": "Tailor",
    "ar": "خياط وفني تعديل ملابس"
   },
   {
    "n": 149,
    "slug": "watch-repairer",
    "en": "Watch Repairer",
    "ar": "مصلح ساعات"
   },
   {
    "n": 150,
    "slug": "furniture-and-antique-restorer",
    "en": "Furniture and Antique Restorer",
    "ar": "مرمم أثاث وتحف"
   }
  ]
 }
];
const OCCUPATIONS = [];
OCCUPATION_CATEGORIES.forEach((cat) => cat.items.forEach((it) => OCCUPATIONS.push({
  slug: it.slug, name_en: it.en, name_ar: it.ar,
  category_en: cat.en, category_ar: cat.ar, launch_order: it.n })));
const TRADE_ALIASES = {
 "bathroom-renovation": "plumber",
 "drain-unblocking": "drain-cleaning-technician",
 "gas-pipe-installation": "gas-fitter",
 "irrigation-plumbing": "irrigation-technician",
 "kitchen-plumbing": "plumber",
 "plumbing": "plumber",
 "plumbing-installation": "plumber",
 "plumbing-repair": "plumber",
 "sanitary-ware-installation": "sanitary-ware-installer",
 "sewage-systems": "drain-cleaning-technician",
 "water-filter-installation": "water-filter-technician",
 "water-heater-installation": "water-heater-technician",
 "water-heater-repair": "water-heater-technician",
 "water-pump-repair": "water-pump-technician",
 "water-tank-cleaning": "water-tank-cleaner",
 "ceiling-fan-installation": "ventilation-fan-technician",
 "distribution-boards": "electrical-panel-technician",
 "earthing-lightning": "earthing-and-lightning-protection-technician",
 "electric-gates": "fence-and-gate-installer",
 "electrical-installation": "residential-electrician",
 "electrical-repair": "residential-electrician",
 "electricity": "residential-electrician",
 "generator-repair": "generator-technician",
 "intercom-installation": "intercom-and-access-control-technician",
 "lighting-installation": "lighting-installer",
 "smart-home-electrical": "smart-home-installer",
 "ups-inverter-repair": "ups-and-inverter-technician",
 "carpentry": "furniture-carpenter",
 "custom-woodwork": "furniture-carpenter",
 "carpentry-repair": "furniture-carpenter",
 "kitchen-cabinets": "kitchen-installer",
 "parquet-flooring": "flooring-installer",
 "pergolas-wooden-structures": "canopy-and-pergola-installer",
 "wardrobes-closets": "furniture-carpenter",
 "wood-polishing": "wood-finisher",
 "wooden-doors-windows": "joiner",
 "building-renovation": "building-restoration-specialist",
 "concrete-work": "concrete-worker",
 "demolition": "demolition-worker",
 "excavation": "excavation-worker",
 "formwork": "formwork-carpenter",
 "masonry": "mason",
 "paving-interlock": "paving-installer",
 "plastering": "plasterer",
 "roofing": "roofer",
 "scaffolding": "scaffolder",
 "steel-fixing": "steel-fixer",
 "waterproofing": "waterproofing-technician",
 "tiling": "tiler",
 "curtains-blinds": "curtain-and-blind-installer",
 "decorative-painting": "painter",
 "epoxy-flooring": "epoxy-flooring-technician",
 "gypsum-board": "drywall-and-ceiling-installer",
 "gypsum-decor": "gypsum-decorator",
 "marble-granite": "marble-and-granite-installer",
 "painting": "painter",
 "stone-cladding": "stone-facade-installer",
 "flooring-vinyl-laminate": "flooring-installer",
 "wallpaper": "wallpaper-installer",
 "ac-cleaning": "air-conditioning-technician",
 "ac-installation": "air-conditioning-technician",
 "ac-repair": "air-conditioning-technician",
 "ac": "air-conditioning-technician",
 "central-ac": "hvac-technician",
 "cold-rooms": "cold-room-technician",
 "freezer-repair": "refrigerator-and-freezer-technician",
 "refrigerator-repair": "refrigerator-and-freezer-technician",
 "ventilation-hoods": "ventilation-fan-technician",
 "dishwasher-repair": "dishwasher-technician",
 "appliances": "small-appliance-repairer",
 "microwave-repair": "microwave-technician",
 "oven-stove-repair": "oven-and-cooker-technician",
 "sewing-machine-repair": "sewing-machine-mechanic",
 "small-appliances-repair": "small-appliance-repairer",
 "tv-repair": "tv-repair-technician",
 "washing-machine-repair": "washing-machine-technician",
 "water-dispenser-repair": "water-filter-technician",
 "computer-repair": "computer-repair-technician",
 "electronics-repair": "tv-repair-technician",
 "game-console-repair": "computer-repair-technician",
 "laptop-repair": "computer-repair-technician",
 "mobile-repair": "mobile-phone-repair-technician",
 "mobile-screen-replacement": "mobile-phone-repair-technician",
 "phones-computers": "mobile-phone-repair-technician",
 "printer-repair": "printer-technician",
 "satellite-receiver": "satellite-dish-installer",
 "sound-systems": "audio-and-home-theater-installer",
 "tablet-repair": "mobile-phone-repair-technician",
 "aluminium-welding": "welder",
 "blacksmith": "blacksmith",
 "iron-doors-gates": "blacksmith",
 "iron-windows-railings": "blacksmith",
 "metal-structures": "welder",
 "welding": "welder",
 "sheet-metal-work": "blacksmith",
 "stainless-steel-work": "blacksmith",
 "aluminum-glass": "aluminum-fabricator",
 "aluminum-windows-doors": "aluminum-fabricator",
 "glass-facades": "curtain-wall-installer",
 "glass-installation": "glazier",
 "mirrors": "glazier",
 "shower-cabins": "glazier",
 "upvc-windows": "aluminum-fabricator",
 "car-ac-repair": "auto-ac-technician",
 "car-battery": "battery-and-oil-service-technician",
 "car-bodywork": "auto-body-repairer",
 "car-diagnostics": "vehicle-diagnostic-technician",
 "car-detailing": "car-detailer",
 "car-electrician": "auto-electrician",
 "car-glass": "auto-glass-technician",
 "car-mechanic": "auto-mechanic",
 "motorcycle-repair": "motorcycle-mechanic",
 "tire-repair": "tire-technician",
 "antique-restoration": "furniture-and-antique-restorer",
 "furniture-assembly": "furniture-assembler",
 "furniture-moving": "mover",
 "mattress-repair": "upholsterer",
 "upholstery": "upholsterer",
 "carpet-cleaning": "carpet-cleaner",
 "deep-cleaning": "house-cleaner",
 "facade-cleaning": "facade-cleaner",
 "home-cleaning": "house-cleaner",
 "pest-control": "pest-control-technician",
 "tank-septic-cleaning": "drain-cleaning-technician",
 "fencing": "fence-and-gate-installer",
 "gardening": "gardener",
 "irrigation-systems": "irrigation-technician",
 "lawn-care": "landscaper",
 "swimming-pool-maintenance": "pool-cleaner",
 "tree-trimming": "tree-surgeon",
 "access-control": "intercom-and-access-control-technician",
 "alarm-systems": "alarm-system-technician",
 "cctv-installation": "cctv-technician",
 "it-support": "network-technician",
 "locksmith": "locksmith",
 "network-installation": "network-technician",
 "safe-repair": "locksmith",
 "wifi-setup": "network-technician",
 "battery-systems": "ups-and-inverter-technician",
 "solar-panel-installation": "solar-panel-technician",
 "solar-maintenance": "solar-panel-technician",
 "solar-water-heater": "solar-panel-technician",
 "barber": "handyman",
 "jewelry-repair": "watch-repairer",
 "key-cutting": "locksmith",
 "photography": "handyman",
 "printing-services": "printer-technician",
 "shoe-repair": "cobbler",
 "tailoring": "tailor",
 "watch-repair": "watch-repairer",
 "delivery-courier": "mover",
 "door-lock-repair": "locksmith",
 "furniture-repair-general": "furniture-carpenter",
 "general-maintenance": "handyman",
 "handyman": "handyman",
 "moving-help": "mover",
 "other-trade": "handyman",
 "window-repair": "joiner"
};
module.exports = { OCCUPATION_CATEGORIES, OCCUPATIONS, TRADE_ALIASES };
