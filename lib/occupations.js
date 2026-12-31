'use strict';
/* TrustFix occupations: hand trades, crafts, maintenance and repair.
   Structure follows ILO ISCO-08 major group 7 (Craft and related trades
   workers: 71 building, 72 metal/machinery, 73 handicraft/printing,
   74 electrical/electronic, 75 wood/garment/other craft) plus related
   service occupations a home-services customer may request. Names are
   TrustFix's own bilingual labels, not copied ISCO text. The same list
   feeds technician registration and customer search. Existing slugs are
   unchanged so current technicians keep their trade. */
const OCCUPATION_CATEGORIES = [
 {
  "en": "Plumbing & Water",
  "ar": "سباكة ومياه",
  "items": [
   {
    "slug": "bathroom-renovation",
    "en": "Bathroom Renovation",
    "ar": "تجديد حمامات"
   },
   {
    "slug": "drain-unblocking",
    "en": "Drain Unblocking",
    "ar": "تسليك صرف ومجاري"
   },
   {
    "slug": "gas-pipe-installation",
    "en": "Gas Pipe Installation",
    "ar": "تركيب مواسير غاز"
   },
   {
    "slug": "irrigation-plumbing",
    "en": "Irrigation Plumbing",
    "ar": "سباكة ري وحدائق"
   },
   {
    "slug": "kitchen-plumbing",
    "en": "Kitchen Plumbing",
    "ar": "سباكة مطابخ"
   },
   {
    "slug": "plumbing",
    "en": "Plumbing",
    "ar": "سباكة"
   },
   {
    "slug": "plumbing-installation",
    "en": "Plumbing Installation",
    "ar": "تركيب سباكة وتأسيس"
   },
   {
    "slug": "plumbing-repair",
    "en": "Plumbing Repair & Leaks",
    "ar": "إصلاح تسريبات السباكة"
   },
   {
    "slug": "sanitary-ware-installation",
    "en": "Sanitary Ware Installation",
    "ar": "تركيب أدوات صحية"
   },
   {
    "slug": "sewage-systems",
    "en": "Septic & Sewage Systems",
    "ar": "بيارات وشبكات صرف"
   },
   {
    "slug": "water-filter-installation",
    "en": "Water Filter Installation",
    "ar": "تركيب فلاتر مياه"
   },
   {
    "slug": "water-heater-installation",
    "en": "Water Heater Installation",
    "ar": "تركيب سخانات مياه"
   },
   {
    "slug": "water-heater-repair",
    "en": "Water Heater Repair",
    "ar": "صيانة سخانات مياه"
   },
   {
    "slug": "water-pump-repair",
    "en": "Water Pump Repair",
    "ar": "صيانة مواتير مياه"
   },
   {
    "slug": "water-tank-cleaning",
    "en": "Water Tank Cleaning",
    "ar": "تنظيف خزانات مياه"
   }
  ]
 },
 {
  "en": "Electrical",
  "ar": "كهرباء",
  "items": [
   {
    "slug": "ceiling-fan-installation",
    "en": "Ceiling Fan Installation",
    "ar": "تركيب مراوح سقف"
   },
   {
    "slug": "distribution-boards",
    "en": "Distribution Boards & Breakers",
    "ar": "لوحات توزيع وقواطع"
   },
   {
    "slug": "earthing-lightning",
    "en": "Earthing & Lightning Protection",
    "ar": "تأريض وحماية من الصواعق"
   },
   {
    "slug": "electric-gates",
    "en": "Electric Gates & Motors",
    "ar": "بوابات كهربائية ومواتير"
   },
   {
    "slug": "electrical-installation",
    "en": "Electrical Installation",
    "ar": "تأسيس وتركيب كهرباء"
   },
   {
    "slug": "electrical-repair",
    "en": "Electrical Repair & Faults",
    "ar": "إصلاح أعطال كهرباء"
   },
   {
    "slug": "electricity",
    "en": "Electricity",
    "ar": "كهرباء"
   },
   {
    "slug": "generator-repair",
    "en": "Generator Repair",
    "ar": "صيانة مولدات كهرباء"
   },
   {
    "slug": "intercom-installation",
    "en": "Intercom Installation",
    "ar": "تركيب إنتركم"
   },
   {
    "slug": "lighting-installation",
    "en": "Lighting Installation",
    "ar": "تركيب إضاءة ونجف"
   },
   {
    "slug": "smart-home-electrical",
    "en": "Smart Home Electrical",
    "ar": "كهرباء منزل ذكي"
   },
   {
    "slug": "ups-inverter-repair",
    "en": "UPS & Inverter Repair",
    "ar": "صيانة UPS وإنفرتر"
   }
  ]
 },
 {
  "en": "Carpentry & Wood",
  "ar": "نجارة وأخشاب",
  "items": [
   {
    "slug": "carpentry",
    "en": "Carpentry",
    "ar": "نجارة"
   },
   {
    "slug": "custom-woodwork",
    "en": "Custom Woodwork",
    "ar": "نجارة حسب الطلب"
   },
   {
    "slug": "carpentry-repair",
    "en": "Furniture & Door Repair",
    "ar": "إصلاح أثاث وأبواب خشب"
   },
   {
    "slug": "kitchen-cabinets",
    "en": "Kitchen Cabinets",
    "ar": "مطابخ خشب"
   },
   {
    "slug": "parquet-flooring",
    "en": "Parquet & Wood Flooring",
    "ar": "باركيه وأرضيات خشب"
   },
   {
    "slug": "pergolas-wooden-structures",
    "en": "Pergolas & Wooden Structures",
    "ar": "برجولات وهياكل خشب"
   },
   {
    "slug": "wardrobes-closets",
    "en": "Wardrobes & Closets",
    "ar": "دواليب ودريسينج"
   },
   {
    "slug": "wood-polishing",
    "en": "Wood Polishing & Varnish",
    "ar": "دهان وتلميع خشب"
   },
   {
    "slug": "wooden-doors-windows",
    "en": "Wooden Doors & Windows",
    "ar": "أبواب وشبابيك خشب"
   }
  ]
 },
 {
  "en": "Building & Construction",
  "ar": "مباني وإنشاءات",
  "items": [
   {
    "slug": "building-renovation",
    "en": "Building Renovation",
    "ar": "ترميم مباني"
   },
   {
    "slug": "concrete-work",
    "en": "Concrete Work",
    "ar": "خرسانة وصب"
   },
   {
    "slug": "demolition",
    "en": "Demolition",
    "ar": "هدم وتكسير"
   },
   {
    "slug": "excavation",
    "en": "Excavation & Earthworks",
    "ar": "حفر وأعمال ترابية"
   },
   {
    "slug": "formwork",
    "en": "Formwork & Shuttering",
    "ar": "نجارة مسلحة وشدات"
   },
   {
    "slug": "masonry",
    "en": "Masonry & Brickwork",
    "ar": "بناء وطوب"
   },
   {
    "slug": "paving-interlock",
    "en": "Paving & Interlock",
    "ar": "رصف وإنترلوك"
   },
   {
    "slug": "plastering",
    "en": "Plastering",
    "ar": "محارة ولياسة"
   },
   {
    "slug": "roofing",
    "en": "Roofing",
    "ar": "أسقف وعزل أسطح"
   },
   {
    "slug": "scaffolding",
    "en": "Scaffolding",
    "ar": "سقالات"
   },
   {
    "slug": "steel-fixing",
    "en": "Steel Fixing",
    "ar": "حدادة مسلحة"
   },
   {
    "slug": "waterproofing",
    "en": "Waterproofing & Insulation",
    "ar": "عزل مائي وحراري"
   }
  ]
 },
 {
  "en": "Finishing & Decor",
  "ar": "تشطيبات وديكور",
  "items": [
   {
    "slug": "tiling",
    "en": "Ceramic & Marble",
    "ar": "سيراميك ورخام"
   },
   {
    "slug": "curtains-blinds",
    "en": "Curtains & Blinds Installation",
    "ar": "تركيب ستائر وبلايندز"
   },
   {
    "slug": "decorative-painting",
    "en": "Decorative Painting",
    "ar": "دهانات ديكورية"
   },
   {
    "slug": "epoxy-flooring",
    "en": "Epoxy Flooring",
    "ar": "أرضيات إيبوكسي"
   },
   {
    "slug": "gypsum-board",
    "en": "Gypsum Board & False Ceilings",
    "ar": "جبس بورد وأسقف معلقة"
   },
   {
    "slug": "gypsum-decor",
    "en": "Gypsum Decor & Cornices",
    "ar": "جبس وديكور وكرانيش"
   },
   {
    "slug": "marble-granite",
    "en": "Marble & Granite Work",
    "ar": "رخام وجرانيت"
   },
   {
    "slug": "painting",
    "en": "Painting",
    "ar": "دهان ونقاشة"
   },
   {
    "slug": "stone-cladding",
    "en": "Stone Cladding",
    "ar": "تكسيات حجر"
   },
   {
    "slug": "flooring-vinyl-laminate",
    "en": "Vinyl & Laminate Flooring",
    "ar": "أرضيات فينيل ولامينيت"
   },
   {
    "slug": "wallpaper",
    "en": "Wallpaper Installation",
    "ar": "تركيب ورق حائط"
   }
  ]
 },
 {
  "en": "Air Conditioning & Refrigeration",
  "ar": "تكييف وتبريد",
  "items": [
   {
    "slug": "ac-cleaning",
    "en": "AC Cleaning & Maintenance",
    "ar": "تنظيف وصيانة دورية تكييف"
   },
   {
    "slug": "ac-installation",
    "en": "AC Installation",
    "ar": "تركيب تكييف"
   },
   {
    "slug": "ac-repair",
    "en": "AC Repair",
    "ar": "صيانة تكييف"
   },
   {
    "slug": "ac",
    "en": "Air Conditioning & Refrigeration",
    "ar": "تكييف وتبريد"
   },
   {
    "slug": "central-ac",
    "en": "Central AC & Ducts",
    "ar": "تكييف مركزي ودكت"
   },
   {
    "slug": "cold-rooms",
    "en": "Cold Rooms",
    "ar": "غرف تبريد وتجميد"
   },
   {
    "slug": "freezer-repair",
    "en": "Freezer Repair",
    "ar": "صيانة ديب فريزر"
   },
   {
    "slug": "refrigerator-repair",
    "en": "Refrigerator Repair",
    "ar": "صيانة ثلاجات"
   },
   {
    "slug": "ventilation-hoods",
    "en": "Ventilation & Hoods",
    "ar": "شفاطات وتهوية"
   }
  ]
 },
 {
  "en": "Home Appliances",
  "ar": "أجهزة منزلية",
  "items": [
   {
    "slug": "dishwasher-repair",
    "en": "Dishwasher Repair",
    "ar": "صيانة غسالات أطباق"
   },
   {
    "slug": "appliances",
    "en": "Home Appliances",
    "ar": "أجهزة منزلية"
   },
   {
    "slug": "microwave-repair",
    "en": "Microwave Repair",
    "ar": "صيانة ميكروويف"
   },
   {
    "slug": "oven-stove-repair",
    "en": "Oven & Stove Repair",
    "ar": "صيانة بوتاجاز وأفران"
   },
   {
    "slug": "sewing-machine-repair",
    "en": "Sewing Machine Repair",
    "ar": "صيانة ماكينات خياطة"
   },
   {
    "slug": "small-appliances-repair",
    "en": "Small Appliances Repair",
    "ar": "صيانة أجهزة صغيرة"
   },
   {
    "slug": "tv-repair",
    "en": "TV Repair",
    "ar": "صيانة تلفزيونات"
   },
   {
    "slug": "washing-machine-repair",
    "en": "Washing Machine Repair",
    "ar": "صيانة غسالات"
   },
   {
    "slug": "water-dispenser-repair",
    "en": "Water Dispenser Repair",
    "ar": "صيانة مبردات مياه"
   }
  ]
 },
 {
  "en": "Electronics, Phones & Computers",
  "ar": "إلكترونيات ومحمول وحواسيب",
  "items": [
   {
    "slug": "computer-repair",
    "en": "Computer Repair & Assembly",
    "ar": "صيانة وتجميع كمبيوتر"
   },
   {
    "slug": "electronics-repair",
    "en": "Electronics Repair",
    "ar": "صيانة إلكترونيات"
   },
   {
    "slug": "game-console-repair",
    "en": "Game Console Repair",
    "ar": "صيانة بلايستيشن وأجهزة ألعاب"
   },
   {
    "slug": "laptop-repair",
    "en": "Laptop Repair",
    "ar": "صيانة لابتوب"
   },
   {
    "slug": "mobile-repair",
    "en": "Mobile Phone Repair",
    "ar": "صيانة محمول"
   },
   {
    "slug": "mobile-screen-replacement",
    "en": "Mobile Screen Replacement",
    "ar": "تغيير شاشات محمول"
   },
   {
    "slug": "phones-computers",
    "en": "Phones & Computers",
    "ar": "هواتف وحواسيب"
   },
   {
    "slug": "printer-repair",
    "en": "Printer Repair",
    "ar": "صيانة طابعات"
   },
   {
    "slug": "satellite-receiver",
    "en": "Satellite & Receiver Installation",
    "ar": "تركيب دش ورسيفر"
   },
   {
    "slug": "sound-systems",
    "en": "Sound Systems Installation",
    "ar": "تركيب أنظمة صوت"
   },
   {
    "slug": "tablet-repair",
    "en": "Tablet Repair",
    "ar": "صيانة تابلت"
   }
  ]
 },
 {
  "en": "Metal, Blacksmithing & Welding",
  "ar": "معادن وحدادة ولحام",
  "items": [
   {
    "slug": "aluminium-welding",
    "en": "Aluminium Welding",
    "ar": "لحام ألومنيوم"
   },
   {
    "slug": "blacksmith",
    "en": "Blacksmithing",
    "ar": "حدادة"
   },
   {
    "slug": "iron-doors-gates",
    "en": "Iron Doors & Gates",
    "ar": "أبواب وبوابات حديد"
   },
   {
    "slug": "iron-windows-railings",
    "en": "Iron Windows & Railings",
    "ar": "شبابيك ودرابزين حديد"
   },
   {
    "slug": "metal-structures",
    "en": "Metal Structures & Hangars",
    "ar": "هياكل معدنية وهناجر"
   },
   {
    "slug": "welding",
    "en": "Metal Welding",
    "ar": "لحام معادن"
   },
   {
    "slug": "sheet-metal-work",
    "en": "Sheet Metal Work",
    "ar": "أعمال صاج"
   },
   {
    "slug": "stainless-steel-work",
    "en": "Stainless Steel Work",
    "ar": "أعمال ستانلس"
   }
  ]
 },
 {
  "en": "Aluminum & Glass",
  "ar": "ألوميتال وزجاج",
  "items": [
   {
    "slug": "aluminum-glass",
    "en": "Aluminum & Glass",
    "ar": "ألوميتال وزجاج"
   },
   {
    "slug": "aluminum-windows-doors",
    "en": "Aluminum Windows & Doors",
    "ar": "شبابيك وأبواب ألوميتال"
   },
   {
    "slug": "glass-facades",
    "en": "Glass Facades",
    "ar": "واجهات زجاجية"
   },
   {
    "slug": "glass-installation",
    "en": "Glass Installation",
    "ar": "تركيب زجاج"
   },
   {
    "slug": "mirrors",
    "en": "Mirrors Installation",
    "ar": "تركيب مرايات"
   },
   {
    "slug": "shower-cabins",
    "en": "Shower Cabins",
    "ar": "كبائن شاور"
   },
   {
    "slug": "upvc-windows",
    "en": "UPVC Windows & Doors",
    "ar": "شبابيك وأبواب UPVC"
   }
  ]
 },
 {
  "en": "Automotive",
  "ar": "سيارات",
  "items": [
   {
    "slug": "car-ac-repair",
    "en": "Car AC Repair",
    "ar": "تكييف سيارات"
   },
   {
    "slug": "car-battery",
    "en": "Car Battery Service",
    "ar": "بطاريات سيارات"
   },
   {
    "slug": "car-bodywork",
    "en": "Car Bodywork & Paint",
    "ar": "سمكرة ودوكو"
   },
   {
    "slug": "car-diagnostics",
    "en": "Car Computer Diagnostics",
    "ar": "كشف أعطال سيارات بالكمبيوتر"
   },
   {
    "slug": "car-detailing",
    "en": "Car Detailing & Polishing",
    "ar": "تلميع وتنظيف سيارات"
   },
   {
    "slug": "car-electrician",
    "en": "Car Electrician",
    "ar": "كهرباء سيارات"
   },
   {
    "slug": "car-glass",
    "en": "Car Glass Replacement",
    "ar": "زجاج سيارات"
   },
   {
    "slug": "car-mechanic",
    "en": "Car Mechanic",
    "ar": "ميكانيكا سيارات"
   },
   {
    "slug": "motorcycle-repair",
    "en": "Motorcycle Repair",
    "ar": "صيانة موتوسيكلات"
   },
   {
    "slug": "tire-repair",
    "en": "Tire Repair & Balancing",
    "ar": "كاوتش وترصيص"
   }
  ]
 },
 {
  "en": "Furniture & Upholstery",
  "ar": "أثاث وتنجيد",
  "items": [
   {
    "slug": "antique-restoration",
    "en": "Antique Restoration",
    "ar": "ترميم أنتيكات"
   },
   {
    "slug": "furniture-assembly",
    "en": "Furniture Assembly",
    "ar": "تركيب أثاث"
   },
   {
    "slug": "furniture-moving",
    "en": "Furniture Moving & Packing",
    "ar": "نقل وتغليف أثاث"
   },
   {
    "slug": "mattress-repair",
    "en": "Mattress Repair",
    "ar": "إصلاح مراتب"
   },
   {
    "slug": "upholstery",
    "en": "Upholstery",
    "ar": "تنجيد"
   }
  ]
 },
 {
  "en": "Cleaning",
  "ar": "تنظيف",
  "items": [
   {
    "slug": "carpet-cleaning",
    "en": "Carpet & Sofa Cleaning",
    "ar": "تنظيف سجاد وكنب"
   },
   {
    "slug": "deep-cleaning",
    "en": "Deep Cleaning",
    "ar": "تنظيف عميق"
   },
   {
    "slug": "facade-cleaning",
    "en": "Facade & Glass Cleaning",
    "ar": "تنظيف واجهات وزجاج"
   },
   {
    "slug": "home-cleaning",
    "en": "Home Cleaning",
    "ar": "تنظيف منازل"
   },
   {
    "slug": "pest-control",
    "en": "Pest Control",
    "ar": "مكافحة حشرات"
   },
   {
    "slug": "tank-septic-cleaning",
    "en": "Septic Tank Cleaning",
    "ar": "شفط وتنظيف بيارات"
   }
  ]
 },
 {
  "en": "Garden & Outdoor",
  "ar": "حدائق وخارجي",
  "items": [
   {
    "slug": "fencing",
    "en": "Fencing Installation",
    "ar": "تركيب أسوار"
   },
   {
    "slug": "gardening",
    "en": "Gardening & Landscaping",
    "ar": "تنسيق حدائق"
   },
   {
    "slug": "irrigation-systems",
    "en": "Irrigation Systems",
    "ar": "شبكات ري"
   },
   {
    "slug": "lawn-care",
    "en": "Lawn Care",
    "ar": "عناية بالنجيلة"
   },
   {
    "slug": "swimming-pool-maintenance",
    "en": "Swimming Pool Maintenance",
    "ar": "صيانة حمامات سباحة"
   },
   {
    "slug": "tree-trimming",
    "en": "Tree Trimming",
    "ar": "تقليم أشجار"
   }
  ]
 },
 {
  "en": "Security, Networks & Cameras",
  "ar": "أمن وشبكات وكاميرات",
  "items": [
   {
    "slug": "access-control",
    "en": "Access Control & Fingerprint",
    "ar": "تحكم دخول وبصمة"
   },
   {
    "slug": "alarm-systems",
    "en": "Alarm Systems",
    "ar": "أنظمة إنذار"
   },
   {
    "slug": "cctv-installation",
    "en": "CCTV Installation",
    "ar": "تركيب كاميرات مراقبة"
   },
   {
    "slug": "it-support",
    "en": "IT Support",
    "ar": "دعم فني كمبيوتر وشبكات"
   },
   {
    "slug": "locksmith",
    "en": "Locksmith & Locks",
    "ar": "أقفال وكوالين"
   },
   {
    "slug": "network-installation",
    "en": "Network Installation",
    "ar": "تركيب شبكات"
   },
   {
    "slug": "safe-repair",
    "en": "Safe Opening & Repair",
    "ar": "فتح وإصلاح خزن"
   },
   {
    "slug": "wifi-setup",
    "en": "Wi-Fi Setup & Coverage",
    "ar": "ضبط وتغطية واي فاي"
   }
  ]
 },
 {
  "en": "Solar & Energy",
  "ar": "طاقة شمسية وطاقة",
  "items": [
   {
    "slug": "battery-systems",
    "en": "Battery & Backup Systems",
    "ar": "بطاريات وأنظمة احتياطية"
   },
   {
    "slug": "solar-panel-installation",
    "en": "Solar Panel Installation",
    "ar": "تركيب ألواح شمسية"
   },
   {
    "slug": "solar-maintenance",
    "en": "Solar System Maintenance",
    "ar": "صيانة أنظمة شمسية"
   },
   {
    "slug": "solar-water-heater",
    "en": "Solar Water Heater",
    "ar": "سخانات شمسية"
   }
  ]
 },
 {
  "en": "Personal & Craft Services",
  "ar": "خدمات شخصية وحرفية",
  "items": [
   {
    "slug": "barber",
    "en": "Barber & Hair Styling",
    "ar": "حلاقة وتصفيف شعر"
   },
   {
    "slug": "jewelry-repair",
    "en": "Jewelry Repair",
    "ar": "إصلاح مجوهرات"
   },
   {
    "slug": "key-cutting",
    "en": "Key Cutting",
    "ar": "نسخ مفاتيح"
   },
   {
    "slug": "photography",
    "en": "Photography & Videography",
    "ar": "تصوير فوتوغرافي وفيديو"
   },
   {
    "slug": "printing-services",
    "en": "Printing Services",
    "ar": "خدمات طباعة"
   },
   {
    "slug": "shoe-repair",
    "en": "Shoe Repair",
    "ar": "إصلاح أحذية"
   },
   {
    "slug": "tailoring",
    "en": "Tailoring",
    "ar": "خياطة وترزي"
   },
   {
    "slug": "watch-repair",
    "en": "Watch Repair",
    "ar": "إصلاح ساعات"
   }
  ]
 },
 {
  "en": "General Maintenance & Other",
  "ar": "صيانة عامة وخدمات أخرى",
  "items": [
   {
    "slug": "delivery-courier",
    "en": "Delivery & Courier",
    "ar": "توصيل ومندوب"
   },
   {
    "slug": "door-lock-repair",
    "en": "Door & Lock Repair",
    "ar": "إصلاح أبواب وأقفال"
   },
   {
    "slug": "furniture-repair-general",
    "en": "General Furniture Repair",
    "ar": "إصلاح أثاث عام"
   },
   {
    "slug": "general-maintenance",
    "en": "General Home Maintenance",
    "ar": "صيانة منزلية عامة"
   },
   {
    "slug": "handyman",
    "en": "Handyman Services",
    "ar": "خدمات عامل صيانة شامل"
   },
   {
    "slug": "moving-help",
    "en": "Moving & Lifting Help",
    "ar": "مساعدة نقل ورفع"
   },
   {
    "slug": "other-trade",
    "en": "Other Trade",
    "ar": "مهنة أخرى"
   },
   {
    "slug": "window-repair",
    "en": "Window Repair",
    "ar": "إصلاح شبابيك"
   }
  ]
 }
];
const OCCUPATIONS = [];
OCCUPATION_CATEGORIES.forEach((cat, ci) => cat.items.forEach((it, ii) => OCCUPATIONS.push({
  slug: it.slug, name_en: it.en, name_ar: it.ar,
  category_en: cat.en, category_ar: cat.ar, launch_order: (ci + 1) * 1000 + ii + 1 })));
module.exports = { OCCUPATION_CATEGORIES, OCCUPATIONS };
