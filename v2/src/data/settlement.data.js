/* Settlement generator tables. All wording is this tool's own; names that follow a book (Distant Lights moods, WWN tags) are names only. Weights are application estimates. */

export const PROFILES = {
  SWN: {
    label: "SWN Planetary Settlement",
    basis: "Stars Without Number",
    code: "SWN",
    modules: {"trade":1,"hinterland":1,"court":0,"community":1,"corporate":0,"logistics":0,"mood":0},
    note: "A settlement on an inhabited world, shaped by its planet, tech level, world tags, trade and factions.",
  },
  "Distant Lights": {
    label: "Distant Lights Frontier Outpost",
    basis: "Distant Lights",
    code: "DL",
    modules: {"trade":1,"hinterland":0,"court":0,"community":1,"corporate":0,"logistics":1,"mood":1},
    note: "A remote, sponsor-dependent installation or young colony: operations, supply lines, staff and mood come first.",
  },
  WWN: {
    label: "WWN Regional Community",
    basis: "Worlds Without Number",
    code: "WWN",
    modules: {"trade":0,"hinterland":1,"court":1,"community":1,"corporate":0,"logistics":0,"mood":0},
    note: "A low-tech community among its villages and fields: community and court tags, tribute, markets and local lords.",
  },
  CWN: {
    label: "CWN Urban / Cyberpunk City",
    basis: "Cities Without Number",
    code: "CWN",
    modules: {"trade":1,"hinterland":0,"court":0,"community":1,"corporate":1,"logistics":0,"mood":0},
    note: "A dense city where corporations, gangs, private security and informal economies divide the streets.",
  },
  Hybrid: {
    label: "Hybrid Custom",
    basis: "Combined modules",
    code: "HY",
    modules: {"trade":1,"hinterland":1,"court":1,"community":1,"corporate":1,"logistics":1,"mood":1},
    note: "Choose the modules that apply. Conflicting defaults are switched off by unticking their module.",
  },
};

export const MODULES = [
  ["trade","Interstellar trade (SWN)"],
  ["hinterland","Rural hinterland (WWN)"],
  ["community","Community tags (WWN)"],
  ["court","Court tags (WWN)"],
  ["corporate","Corporate and street power (CWN)"],
  ["logistics","Outpost logistics (Distant Lights)"],
  ["mood","Outpost mood (Distant Lights)"],
];

export const CLASSES = [
  {"n":"Temporary camp","lo":8,"hi":150,"tier":0,"form":"terrain","w":{"DL":2,"WWN":1},"tl":[0,5]},
  {"n":"Work camp","lo":30,"hi":500,"tier":0,"form":"terrain","w":{"DL":3,"SWN":1,"WWN":1},"tl":[0,5]},
  {"n":"Research station","lo":6,"hi":200,"tier":1,"form":"terrain","w":{"DL":3,"SWN":1},"tl":[3,5]},
  {"n":"Military installation","lo":40,"hi":3000,"tier":1,"form":"terrain","w":{"DL":2,"SWN":1,"WWN":1,"CWN":0.3},"tl":[0,5]},
  {"n":"Remote outpost","lo":10,"hi":400,"tier":1,"form":"terrain","w":{"DL":4,"SWN":1},"tl":[2,5]},
  {"n":"Mining or extraction settlement","lo":80,"hi":6000,"tier":2,"form":"terrain","w":{"DL":3,"SWN":2,"WWN":1},"tl":[0,5]},
  {"n":"Hamlet","lo":25,"hi":160,"tier":1,"form":"terrain","w":{"WWN":3,"SWN":1,"DL":1},"tl":[0,4]},
  {"n":"Village","lo":150,"hi":1500,"tier":2,"form":"terrain","w":{"WWN":5,"SWN":2},"tl":[0,4]},
  {"n":"Small town","lo":1200,"hi":6000,"tier":2,"form":"terrain","w":{"WWN":3,"SWN":3,"DL":0.5},"tl":[0,5]},
  {"n":"Market town","lo":2500,"hi":15000,"tier":3,"form":"terrain","w":{"WWN":3,"SWN":2},"tl":[0,5]},
  {"n":"Frontier town","lo":600,"hi":8000,"tier":2,"form":"terrain","w":{"DL":2,"SWN":3,"WWN":1},"tl":[1,5]},
  {"n":"Industrial town","lo":4000,"hi":30000,"tier":3,"form":"terrain","w":{"SWN":2,"CWN":1,"WWN":0.3},"tl":[2,5]},
  {"n":"City","lo":20000,"hi":180000,"tier":3,"form":"terrain","w":{"SWN":3,"WWN":2,"CWN":2},"tl":[1,5]},
  {"n":"Major city","lo":180000,"hi":900000,"tier":4,"form":"terrain","w":{"SWN":2,"WWN":0.6,"CWN":3},"tl":[1,5]},
  {"n":"Metropolis","lo":900000,"hi":6000000,"tier":4,"form":"terrain","w":{"SWN":1,"CWN":3},"tl":[3,5]},
  {"n":"Megacity","lo":6000000,"hi":45000000,"tier":4,"form":"terrain","w":{"SWN":0.3,"CWN":2},"tl":[3,5]},
  {"n":"Arcology","lo":30000,"hi":2500000,"tier":4,"form":"tower","w":{"CWN":1.5,"SWN":0.5},"tl":[4,5]},
  {"n":"Megastructure or enclosed habitat","lo":5000,"hi":600000,"tier":3,"form":"tower","w":{"SWN":0.4,"CWN":0.6,"DL":0.3},"tl":[4,5]},
  {"n":"Orbital settlement","lo":300,"hi":250000,"tier":3,"form":"ring","w":{"SWN":0.6,"DL":0.8},"tl":[4,5]},
  {"n":"Asteroid or moon settlement","lo":60,"hi":60000,"tier":2,"form":"tunnel","w":{"DL":1.2,"SWN":0.5},"tl":[3,5]},
  {"n":"Subterranean settlement","lo":300,"hi":120000,"tier":3,"form":"tunnel","w":{"SWN":0.5,"DL":0.6,"WWN":0.3},"tl":[0,5]},
  {"n":"Floating or oceanic settlement","lo":500,"hi":90000,"tier":3,"form":"platform","w":{"SWN":0.4,"DL":0.3,"CWN":0.3},"tl":[3,5]},
];

export const CLASS_ALIAS = {
  outpost: "Remote outpost",
  town: "Small town",
  "mining town": "Mining or extraction settlement",
  "mining settlement": "Mining or extraction settlement",
  station: "Research station",
  base: "Military installation",
  camp: "Work camp",
  orbital: "Orbital settlement",
  habitat: "Megastructure or enclosed habitat",
};

export const SCALES = [
  ["Tiny",0],
  ["Small",500],
  ["Medium",10000],
  ["Large",150000],
  ["Major",1500000],
  ["Megastructure",20000000],
];

export const STATUS = ["Active","Growing","Stable","Declining","Abandoned","Ruined","Contested","Occupied"];

export const MODES = ["Quick","Guided","Custom","Manual"];

export const POP_TYPES = ["Exact","Estimate","Census","Approximate","Unknown"];

export const TRENDS = ["Growing","Stable","Declining","Volatile","Unknown"];

export const ORIGINS = ["Planned","Organic","Colonial","Indigenous","Military","Corporate","Religious","Refugee","Penal","Accidental","Inherited"];

export const SITE_TYPES = ["Coastal","River","Island","Plain","Hill","Mountain","Valley","Plateau","Desert","Forest","Marsh","Ice","Cave","Underground","Crater","Orbital","Ocean","Asteroid"];

export const SIM_INTERVALS = {"None":0,"Timeline":-1,"Decadal":10,"Five Years":5,"Annual":1};

export const FOUNDING = [
  {"n":"Resource extraction","w":{"DL":5,"SWN":3,"WWN":2,"CWN":0.5},"site":{"resource":3,"route":1.2,"water":0.6,"build":0.6},"ind":["Mineral extraction","Ore processing"],"origin":["Corporate","Colonial","Planned"],"purpose":"Extracting and shipping {resource}","kinds":"camp outpost town"},
  {"n":"Agriculture or food production","w":{"WWN":5,"SWN":2,"DL":1.5},"site":{"food":3,"water":2,"build":1},"ind":["Grain farming","Herding","Food processing"],"origin":["Organic","Colonial","Planned"],"purpose":"Feeding itself and the settlements that buy its surplus","kinds":"rural town"},
  {"n":"Trade crossroads","w":{"WWN":3,"SWN":2,"CWN":1},"site":{"route":3,"water":1,"build":1},"ind":["Wholesale trade","Hospitality","Carting and haulage"],"origin":["Organic"],"purpose":"Buying, selling and moving goods between regions","kinds":"town city"},
  {"n":"Port or transport hub","w":{"SWN":3,"WWN":2,"CWN":2,"DL":1},"site":{"coast":3,"route":2,"build":1},"ind":["Port services","Warehousing","Shipbuilding and repair"],"origin":["Planned","Organic"],"purpose":"Moving people and cargo between land, sea and orbit","kinds":"town city"},
  {"n":"Military or defensive position","w":{"DL":2,"SWN":2,"WWN":3,"CWN":0.5},"site":{"defence":3,"route":1.5,"water":1},"ind":["Garrison supply","Arms and repair"],"origin":["Military","Planned"],"purpose":"Holding ground that someone needs held","kinds":"outpost town"},
  {"n":"Research or scientific work","w":{"DL":4,"SWN":2,"CWN":0.5},"site":{"resource":1.5,"shelter":1,"hazard":-0.5},"ind":["Research and analysis"],"origin":["Planned","Corporate"],"purpose":"Studying {feature}","kinds":"camp outpost"},
  {"n":"Religious or cultural significance","w":{"WWN":3,"SWN":1,"DL":0.5},"site":{"defence":0.5,"water":1,"shelter":1},"ind":["Temple economy","Crafts and relics"],"origin":["Religious","Organic"],"purpose":"Keeping a sacred place and the people who serve it","kinds":"rural town"},
  {"n":"Political administration","w":{"SWN":2,"WWN":2,"CWN":1.5},"site":{"route":2,"water":1.5,"build":1.5,"defence":1},"ind":["Administration","Professional services"],"origin":["Planned"],"purpose":"Governing the surrounding region","kinds":"town city"},
  {"n":"Industrial production","w":{"SWN":3,"CWN":3,"WWN":0.6,"DL":0.6},"site":{"energy":2,"water":1.5,"route":1.5,"resource":1},"ind":["Heavy manufacturing","Light manufacturing","Fabrication"],"origin":["Corporate","Planned"],"purpose":"Turning raw materials into manufactured goods","kinds":"town city"},
  {"n":"Refuge or shelter","w":{"DL":2,"SWN":1.5,"WWN":1.5,"CWN":0.5},"site":{"shelter":3,"defence":2,"hazard":-1},"ind":["Subsistence farming","Salvage"],"origin":["Refugee","Accidental"],"purpose":"Keeping its people out of reach of {threat}","kinds":"camp rural town"},
  {"n":"Strategic control","w":{"SWN":2,"WWN":2,"DL":1.5,"CWN":1},"site":{"route":2.5,"defence":2},"ind":["Garrison supply","Tolls and customs"],"origin":["Military","Colonial"],"purpose":"Controlling a passage that others must use","kinds":"outpost town"},
  {"n":"Tourism or recreation","w":{"SWN":1.5,"CWN":1,"WWN":0.3},"site":{"coast":1.5,"hazard":-1.5,"water":1},"ind":["Hospitality","Entertainment"],"origin":["Corporate","Planned"],"purpose":"Selling comfort, spectacle and scenery to visitors","kinds":"town"},
  {"n":"Pilgrimage","w":{"WWN":2,"SWN":1},"site":{"shelter":0.5,"route":1},"ind":["Hospitality","Temple economy"],"origin":["Religious"],"purpose":"Housing, feeding and guiding pilgrims","kinds":"rural town"},
  {"n":"Access to a unique natural or technological feature","w":{"DL":3,"SWN":2,"WWN":1},"site":{"resource":2,"hazard":0.5},"ind":["Research and analysis","Specialist extraction"],"origin":["Planned","Corporate"],"purpose":"Exploiting {feature}","kinds":"camp outpost town"},
  {"n":"Settlement around an existing ruin or ancient structure","w":{"SWN":2,"DL":2,"WWN":2,"CWN":0.5},"site":{"shelter":2,"resource":1},"ind":["Salvage","Research and analysis"],"origin":["Inherited","Accidental","Organic"],"purpose":"Living in, studying or stripping {ruin}","kinds":"camp outpost town"},
  {"n":"Accidental growth around a facility or route","w":{"SWN":2,"WWN":2,"CWN":2,"DL":1},"site":{"route":2.5,"water":1},"ind":["Hospitality","Carting and haulage","Informal trade"],"origin":["Accidental","Organic"],"purpose":"Serving the traffic of {facility}","kinds":"town city"},
];

export const INDUSTRIES = [
  {"n":"Mineral extraction","out":{"Mineral":3,"Rare":0.4},"inp":{"Tool":1,"Survival":0.4},"fac":["mine"],"tl":[0,5],"theme":"extraction"},
  {"n":"Ore processing","out":{"Mineral":1.5,"Rare":0.3},"inp":{"Tool":0.6,"Postech":0.3},"fac":["refinery"],"tl":[1,5],"theme":"extraction"},
  {"n":"Specialist extraction","out":{"Rare":2,"Alien":0.3},"inp":{"Tool":1,"Astronautic":0.3},"fac":["mine","lab"],"tl":[3,5],"theme":"extraction"},
  {"n":"Grain farming","out":{"Agricultural":3},"inp":{"Tool":0.4,"Low Tech":0.3},"fac":["farms","granary"],"tl":[0,5],"theme":"farming"},
  {"n":"Herding","out":{"Livestock":2,"Agricultural":0.5},"inp":{"Low Tech":0.3},"fac":["pens"],"tl":[0,5],"theme":"farming"},
  {"n":"Food processing","out":{"Agricultural":1.2,"Consumer":0.3},"inp":{"Agricultural":1,"Tool":0.3},"fac":["foodplant"],"tl":[2,5],"theme":"farming"},
  {"n":"Subsistence farming","out":{"Agricultural":1},"inp":{"Tool":0.2},"fac":["farms"],"tl":[0,5],"theme":"farming"},
  {"n":"Wholesale trade","out":{"Consumer":0.4},"inp":{"Consumer":0.6,"Luxury":0.3},"fac":["market","warehouse"],"tl":[0,5],"theme":"trade"},
  {"n":"Informal trade","out":{"Consumer":0.2},"inp":{"Consumer":0.3},"fac":["market"],"tl":[0,5],"theme":"trade"},
  {"n":"Hospitality","out":{"Cultural":0.3},"inp":{"Agricultural":0.6,"Luxury":0.4},"fac":["inn"],"tl":[0,5],"theme":"service"},
  {"n":"Entertainment","out":{"Cultural":1},"inp":{"Luxury":0.6,"Consumer":0.4},"fac":["venue"],"tl":[0,5],"theme":"service"},
  {"n":"Carting and haulage","out":{"Vehicle":0.2},"inp":{"Vehicle":0.6,"Livestock":0.2},"fac":["depot"],"tl":[0,5],"theme":"trade"},
  {"n":"Port services","out":{"Astronautic":0.3},"inp":{"Astronautic":0.5,"Tool":0.3},"fac":["port","warehouse","customs"],"tl":[0,5],"theme":"trade"},
  {"n":"Warehousing","out":{},"inp":{"Tool":0.2},"fac":["warehouse"],"tl":[0,5],"theme":"trade"},
  {"n":"Shipbuilding and repair","out":{"Vehicle":1,"Astronautic":0.6},"inp":{"Mineral":1,"Tool":0.6},"fac":["shipyard"],"tl":[1,5],"theme":"industry"},
  {"n":"Garrison supply","out":{"Military":0.3},"inp":{"Military":1,"Agricultural":0.6},"fac":["barracks","armoury"],"tl":[0,5],"theme":"military"},
  {"n":"Arms and repair","out":{"Military":1},"inp":{"Mineral":0.6,"Tool":0.4},"fac":["workshop","armoury"],"tl":[0,5],"theme":"military"},
  {"n":"Research and analysis","out":{"Medical":0.2,"Biotech":0.3},"inp":{"Postech":1,"Medical":0.3},"fac":["lab"],"tl":[2,5],"theme":"research"},
  {"n":"Temple economy","out":{"Religious":1.2,"Cultural":0.3},"inp":{"Agricultural":0.4,"Luxury":0.2},"fac":["temple"],"tl":[0,5],"theme":"religion"},
  {"n":"Crafts and relics","out":{"Religious":0.6,"Cultural":0.6,"Low Tech":0.4},"inp":{"Mineral":0.2},"fac":["workshop"],"tl":[0,4],"theme":"religion"},
  {"n":"Administration","out":{},"inp":{"Consumer":0.4,"Postech":0.2},"fac":["admin","court"],"tl":[0,5],"theme":"admin"},
  {"n":"Professional services","out":{"Cultural":0.2},"inp":{"Consumer":0.4,"Postech":0.3},"fac":["office"],"tl":[1,5],"theme":"admin"},
  {"n":"Heavy manufacturing","out":{"Tool":1.5,"Vehicle":0.8,"Postech":0.6},"inp":{"Mineral":2,"Rare":0.3},"fac":["factory","power"],"tl":[2,5],"theme":"industry"},
  {"n":"Light manufacturing","out":{"Consumer":1.5,"Low Tech":0.6},"inp":{"Mineral":0.5,"Agricultural":0.3},"fac":["factory"],"tl":[1,5],"theme":"industry"},
  {"n":"Fabrication","out":{"Postech":1.2,"Tool":0.8},"inp":{"Mineral":0.8,"Rare":0.3},"fac":["factory","fabber"],"tl":[4,5],"theme":"industry"},
  {"n":"Salvage","out":{"Pretech":0.3,"Tool":0.3},"inp":{"Tool":0.4,"Survival":0.3},"fac":["scrapyard"],"tl":[0,5],"theme":"extraction"},
  {"n":"Tolls and customs","out":{},"inp":{"Consumer":0.2},"fac":["customs"],"tl":[0,5],"theme":"admin"},
  {"n":"Data services","out":{"Postech":0.6,"Cultural":0.3},"inp":{"Postech":0.6},"fac":["datacentre"],"tl":[3,5],"theme":"corporate"},
  {"n":"Corporate headquarters","out":{"Postech":0.3},"inp":{"Luxury":0.6,"Postech":0.6},"fac":["corphq","office"],"tl":[3,5],"theme":"corporate"},
  {"n":"Fishing and aquaculture","out":{"Agricultural":2},"inp":{"Tool":0.3},"fac":["docks"],"tl":[0,5],"theme":"farming"},
  {"n":"Timber and forestry","out":{"Agricultural":1},"inp":{"Tool":0.4},"fac":["sawmill"],"tl":[0,5],"theme":"extraction"},
  {"n":"Biotech production","out":{"Biotech":1.5,"Medical":0.6},"inp":{"Agricultural":0.6,"Postech":0.4},"fac":["lab","factory"],"tl":[4,5],"theme":"research"},
  {"n":"Black market","out":{"Luxury":0.4,"Maltech":0.05},"inp":{"Luxury":0.4,"Military":0.2},"fac":["blackmarket"],"tl":[0,5],"theme":"crime"},
];

export const FACILITIES = {
  housing: ["Habitation",["Cottages and longhouses","Housing blocks","Residential modules"],"Where most people sleep","shelter"],
  farms: ["Food production and storage",["Fields and orchards","Mechanised farms","Hydroponic farms"],"Grows the food the settlement eats or sells","food"],
  granary: ["Food production and storage",["Granary","Cold store","Food stores"],"Holds the food reserve","food"],
  pens: ["Food production and storage",["Pastures and pens","Stockyards","Vat-meat tanks"],"Raises animals or protein","food"],
  foodplant: ["Food production and storage",["Mill and bakehouse","Food processing plant","Food synthesis plant"],"Turns raw crops into food that keeps","food"],
  water: ["Water extraction and treatment",["Wells and cisterns","Pumping station and reservoir","Water reclamation plant"],"Supplies drinking and working water","water"],
  power: ["Power generation and distribution",["Watermill and wood stores","Power station","Fusion plant"],"Keeps the lights and machines running","power"],
  clinic: ["Medical",["Healer’s house","Clinic","Medical centre"],"Treats the sick and injured","medicine"],
  hospital: ["Medical",["Hospice","Hospital","Regional medical centre"],"Handles serious illness and surgery","medicine"],
  lab: ["Research",["Scholars’ hall","Research laboratory","Research complex"],"Studies, tests and records",null],
  mine: ["Industrial",["Mine workings","Mine complex","Automated extraction site"],"Takes the resource out of the ground",null],
  refinery: ["Industrial",["Smelter","Ore processing plant","Refinery"],"Concentrates and refines the raw product",null],
  factory: ["Industrial",["Workshops and mills","Factory district","Automated foundry"],"Makes goods for sale",null],
  fabber: ["Industrial",["Master workshop","Machine shop","Fabrication bay"],"Builds parts and tools to order",null],
  workshop: ["Workshops and repair",["Smithy and workshops","Repair shops","Maintenance bay"],"Keeps tools, vehicles and equipment working","parts"],
  scrapyard: ["Workshops and repair",["Salvage heaps","Scrapyard","Reclamation yard"],"Strips and sorts salvage","parts"],
  sawmill: ["Industrial",["Sawpit and timber yard","Sawmill","Bio-timber plant"],"Cuts and seasons timber",null],
  warehouse: ["Warehousing",["Storehouses","Warehouses","Logistics depot"],"Stores goods in transit",null],
  depot: ["Transport",["Stables and carters’ yard","Vehicle depot","Transit depot"],"Keeps the vehicles and draught animals","transport"],
  admin: ["Administration",["Hall of the ruler","Administration building","Administrative centre"],"Where decisions are made and recorded",null],
  court: ["Administration",["Moot hall","Courthouse","Arbitration offices"],"Settles disputes and passes judgement",null],
  office: ["Administration",["Counting houses","Office blocks","Office towers"],"Clerks, lawyers, brokers and agents work here",null],
  school: ["Education",["Temple school","School","Education centre"],"Teaches the young",null],
  temple: ["Religious",["Shrine and temple","Church","Temple complex"],"Worship, ritual and charity",null],
  market: ["Trade and market",["Market square","Market hall","Trade exchange"],"Where goods change hands",null],
  blackmarket: ["Trade and market",["Thieves’ market","Black market","Grey-market exchange"],"Sells what the law forbids",null],
  inn: ["Hospitality",["Inns and taverns","Hotels and bars","Hospitality strip"],"Feeds and houses visitors",null],
  venue: ["Recreation",["Fairground","Theatres and arenas","Entertainment complex"],"Spectacle and leisure",null],
  barracks: ["Security and defence",["Barracks","Garrison","Security headquarters"],"Houses the armed forces","security"],
  armoury: ["Security and defence",["Armoury","Armoury and magazine","Weapons store"],"Stores weapons and ammunition","security"],
  walls: ["Security and defence",["Palisade and gates","Perimeter fence and checkpoints","Defence perimeter"],"Keeps threats out and controls who enters","security"],
  watch: ["Security and defence",["Watchtower","Police station","Security post"],"Keeps order and watches the approaches","security"],
  comms: ["Communications",["Signal tower and couriers","Radio mast","Comms array"],"Talks to the outside world","comms"],
  datacentre: ["Communications",["Archive","Data centre","Data vault"],"Holds and moves information","comms"],
  sanitation: ["Waste and sanitation",["Middens and drains","Sewage works","Waste recycler"],"Takes waste away","waste"],
  lifesupport: ["Environmental control",["Windbreaks and shelters","Environmental plant","Life-support core"],"Keeps the inside habitable","air"],
  emergency: ["Emergency response",["Fire watch","Fire and rescue station","Emergency response centre"],"Answers fires, collapses and accidents",null],
  port: ["Transport",["Harbour","Port and landing field","Starport terminal"],"Moves people and cargo in and out","transport"],
  pad: ["Transport",["Landing ground","Landing pad","Shuttle pad"],"Where craft set down","transport"],
  docks: ["Transport",["Jetties","Docks","Marine terminal"],"Boats load and unload","transport"],
  customs: ["Transport",["Toll house","Customs post","Customs and inspection"],"Inspects, taxes and records cargo",null],
  shipyard: ["Industrial",["Boatyard","Shipyard","Orbital yard tender"],"Builds and repairs ships",null],
  corphq: ["Administration",["Merchant house","Corporate offices","Corporate campus"],"Headquarters of the dominant company",null],
  fuel: ["Power generation and distribution",["Fuel stores","Fuel depot","Fuel refinery"],"Stores and refines fuel","fuel"],
  ruinsite: ["Research",["Old ruins","Excavation site","Excavation and containment"],"The ancient structure the settlement grew around",null],
};

export const CONDITIONS = ["Pristine","Good","Serviceable","Worn","Failing","Derelict"];

export const ACCESS = ["Public","Residents","Restricted","Private","Secret"];

export const CAPACITY = ["Minimal","Small","Medium","Large","Very large"];

export const GOVERNMENTS = [
  {"n":"Local elder or council","w":{"WWN":4,"SWN":1,"DL":1},"titles":["Eldest","Speaker of the Council"],"legit":"High","enforce":"Community watch"},
  {"n":"Clan or tribal leadership","w":{"WWN":2,"SWN":0.5},"titles":["Clan chief","Headwoman"],"legit":"High","enforce":"Kin-warriors"},
  {"n":"Merchant council","w":{"WWN":2,"SWN":2,"CWN":1},"titles":["First Merchant","Chair of the Exchange"],"legit":"Mixed","enforce":"Hired guards"},
  {"n":"Guild or trade association","w":{"WWN":2,"SWN":1,"CWN":0.5},"titles":["Guildmaster","Master of the Hall"],"legit":"Mixed","enforce":"Guild wardens"},
  {"n":"Religious authority","w":{"WWN":2,"SWN":1},"titles":["High Priest","Abbess","Prelate"],"legit":"High","enforce":"Temple wardens"},
  {"n":"Military commander","w":{"DL":2,"SWN":1,"WWN":1.5},"titles":["Commandant","Garrison Captain"],"legit":"Mixed","enforce":"Garrison troops"},
  {"n":"Corporate management","w":{"DL":3,"SWN":2,"CWN":4},"titles":["Site Director","General Manager","Regional Vice-President"],"legit":"Low","enforce":"Corporate security"},
  {"n":"Government-appointed administrator","w":{"SWN":2,"DL":1,"CWN":1,"WWN":1},"titles":["Administrator","Prefect","Reeve"],"legit":"Mixed","enforce":"Constabulary"},
  {"n":"Colonial governor","w":{"DL":2,"SWN":1.5},"titles":["Governor","Resident-General"],"legit":"Low","enforce":"Colonial militia"},
  {"n":"Technocracy","w":{"SWN":1,"DL":1.5,"CWN":0.5},"titles":["Chief Engineer","Director of Operations"],"legit":"Mixed","enforce":"Security detail"},
  {"n":"Popular assembly","w":{"SWN":1.5,"WWN":1,"DL":1,"CWN":0.5},"titles":["Moderator","Mayor"],"legit":"High","enforce":"Elected constables"},
  {"n":"Aristocratic or hereditary ruler","w":{"WWN":4,"SWN":1},"titles":["Baron","Countess","Lord of the Manor"],"legit":"Mixed","enforce":"Household knights"},
  {"n":"Collective or communal administration","w":{"DL":1,"SWN":1,"WWN":0.5},"titles":["Coordinator","Rotating Chair"],"legit":"High","enforce":"Volunteer patrols"},
  {"n":"Informal power broker","w":{"CWN":2,"SWN":1,"DL":1,"WWN":1},"titles":["Fixer","Boss"],"legit":"Low","enforce":"Enforcers"},
  {"n":"No effective central authority","w":{"CWN":1,"SWN":0.5,"DL":0.5,"WWN":0.5},"titles":["(none)"],"legit":"None","enforce":"None"},
];

export const SECURITY = ["Walls, gates and watchtowers","Patrols and militia","Professional military","Police or constabulary","Private security","Corporate security","Automated defence","Informal protection","Criminal control","No effective security"];

export const LEGITIMACY = ["Unquestioned","Accepted","Grudging","Contested","Rejected"];

export const MOODS = [
  {"n":"Desperate","g":"One more failure and the place goes under","theme":"decline"},
  {"n":"Reckless","g":"Shortcuts are taken and nobody counts the cost","theme":"growth"},
  {"n":"Despairing","g":"People have stopped believing it will get better","theme":"decline"},
  {"n":"Excited","g":"Something new has everyone talking and hoping","theme":"growth"},
  {"n":"Bitter","g":"Old grievances sour every exchange","theme":"power"},
  {"n":"Contented","g":"Things work well enough that nobody wants change","theme":"prosperity"},
  {"n":"Ambitious","g":"The leaders and many residents want more and want it soon","theme":"growth"},
  {"n":"Secretive","g":"Questions are answered with silence or a lie","theme":"secrets"},
  {"n":"Nationalistic","g":"Loyalty to the flag, company or people is loud and expected","theme":"outsiders"},
  {"n":"Chaotic","g":"Nobody quite knows who decides what","theme":"power"},
  {"n":"Drudging","g":"Long shifts, grey routine, little hope of change","theme":"labour"},
  {"n":"Overconfident","g":"Everyone is sure the hard part is over","theme":"growth"},
];

export const URBAN_TAGS = [
  {"n":"Corporate Enclave","g":"A walled corporate zone runs its own law","theme":"corporate","cat":"urban"},
  {"n":"Gang Turf","g":"Street crews divide the blocks between them","theme":"crime","cat":"urban"},
  {"n":"Surveillance Grid","g":"Cameras, drones and data brokers watch everything","theme":"corporate","cat":"urban"},
  {"n":"Black Clinics","g":"Unlicensed surgeons do work no hospital will","theme":"crime","cat":"urban"},
  {"n":"Data Haven","g":"Information is hidden, bought and sold here","theme":"tech","cat":"urban"},
  {"n":"Private Transit","g":"The trains, lifts and roads belong to a company","theme":"corporate","cat":"urban"},
  {"n":"Sprawl Squats","g":"Thousands live in places never meant for housing","theme":"poverty","cat":"urban"},
  {"n":"Protection Racket","g":"Every business pays someone not to burn","theme":"crime","cat":"urban"},
  {"n":"Contested Plaza","g":"A public space several powers want to own","theme":"power","cat":"urban"},
  {"n":"Company Scrip","g":"Wages are paid in money only the company accepts","theme":"corporate","cat":"urban"},
  {"n":"Augmentation Craze","g":"Cheap implants are changing the streets","theme":"tech","cat":"urban"},
  {"n":"Rotten Precinct","g":"The police are one more gang","theme":"crime","cat":"urban"},
];

export const THEME_RX = [
  ["crime",{}],
  ["power",{}],
  ["religion",{}],
  ["decline",{}],
  ["growth",{}],
  ["war",{}],
  ["outsiders",{}],
  ["environment",{}],
  ["culture",{}],
  ["tech",{}],
  ["corporate",{}],
  ["secrets",{}],
  ["labour",{}],
];

export const FANTASY_RX = {};

export const WORLD_TAG_FX = {
  "Abandoned Colony": {
    th: ["decline","secrets"],
    found: ["Settlement around an existing ruin or ancient structure"],
    fac: "ruinsite",
    prob: "Social",
  },
  "Alien Ruins": {
    th: ["secrets","tech"],
    found: ["Settlement around an existing ruin or ancient structure","Research or scientific work"],
    fac: "ruinsite",
    ind: ["Salvage","Research and analysis"],
  },
  "Altered Humanity": {"th":["outsiders","culture"]},
  "Area 51": {"th":["secrets"],"prob":"Political"},
  "Badlands World": {"th":["environment"],"hz":"Toxic badlands","prob":"Environmental"},
  "Bubble Cities": {"th":["tech","environment"],"sealed":1},
  "Civil War": {"th":["war","power"],"prob":"Military","hz":"Fighting nearby"},
  "Cold War": {"th":["secrets","war"],"prob":"Political"},
  "Colonized Population": {"th":["outsiders","power"],"prob":"Political"},
  "Cultural Power": {"th":["culture"],"ind":["Entertainment"]},
  Cybercommunists: {"th":["tech","power"]},
  Cyborgs: {"th":["tech"]},
  "Cyclical Doom": {"th":["decline","environment"],"hz":"The recurring catastrophe","prob":"Environmental"},
  "Desert World": {"th":["environment"],"hz":"Dust storms and drought"},
  "Doomed World": {"th":["decline"],"prob":"Environmental","hz":"The coming end"},
  "Dying Race": {"th":["decline","outsiders"]},
  "Eugenic Cult": {"th":["religion","secrets"]},
  "Exchange Consulate": {"th":["growth"],"ind":["Wholesale trade"],"found":["Trade crossroads"]},
  "Fallen Hegemon": {"th":["decline","power"]},
  "Feral World": {"th":["decline","war"],"prob":"Criminal"},
  "Flying Cities": {"th":["tech"],"form":"platform"},
  "Forbidden Tech": {"th":["tech","secrets"],"prob":"Technological"},
  "Former Warriors": {"th":["war"]},
  "Freak Geology": {
    th: ["environment"],
    hz: "Unstable ground",
    found: ["Access to a unique natural or technological feature"],
  },
  "Freak Weather": {"th":["environment"],"hz":"Violent weather"},
  "Friendly Foe": {"th":["outsiders"]},
  "Gold Rush": {
    th: ["growth","crime"],
    found: ["Resource extraction"],
    ind: ["Mineral extraction"],
    prob: "Criminal",
  },
  "Great Work": {"th":["culture","labour"],"found":["Access to a unique natural or technological feature"]},
  Hatred: {"th":["outsiders","war"]},
  "Heavy Industry": {"th":["labour","growth"],"ind":["Heavy manufacturing"],"found":["Industrial production"]},
  "Heavy Mining": {"th":["labour"],"ind":["Mineral extraction","Ore processing"],"found":["Resource extraction"]},
  "Hedonistic World": {"th":["culture"],"ind":["Entertainment","Hospitality"],"found":["Tourism or recreation"]},
  "Holy War": {"th":["religion","war"],"prob":"Religious"},
  "Hostile Biosphere": {"th":["environment"],"hz":"Predatory or toxic wildlife","prob":"Environmental"},
  "Hostile Space": {"th":["war"],"prob":"Military"},
  Immortals: {"th":["power","culture"]},
  "Local Specialty": {"th":["growth"],"prob":"Economic"},
  "Local Tech": {"th":["tech"]},
  "Major Spaceyard": {"th":["tech","labour"],"ind":["Shipbuilding and repair"],"found":["Port or transport hub"]},
  Mandarinate: {"th":["power"]},
  "Mandate Base": {"th":["tech","secrets"],"fac":"ruinsite"},
  Maneaters: {"th":["secrets","outsiders"]},
  Megacorps: {"th":["corporate"],"ind":["Corporate headquarters"]},
  Mercenaries: {"th":["war"]},
  "Minimal Contact": {"th":["outsiders"],"prob":"External or diplomatic"},
  "Misandry/Misogyny": {"th":["culture","power"]},
  "Night World": {"th":["environment"],"hz":"Endless dark"},
  Nomads: {"th":["culture"]},
  "Oceanic World": {"th":["environment"],"form":"platform","ind":["Fishing and aquaculture"]},
  "Out of Contact": {"th":["outsiders"]},
  "Outpost World": {"th":["growth"],"prob":"Logistical"},
  "Perimeter Agency": {"th":["secrets","tech"]},
  "Pilgrimage Site": {"th":["religion"],"found":["Pilgrimage"]},
  "Pleasure World": {"th":["culture"],"ind":["Hospitality","Entertainment"],"found":["Tourism or recreation"]},
  "Police State": {"th":["power","secrets"],"prob":"Political"},
  "Post-Scarcity": {"th":["growth"]},
  "Preceptor Archive": {"th":["tech","culture"],"fac":"lab"},
  "Pretech Cultists": {"th":["religion","tech"]},
  "Primitive Aliens": {"th":["outsiders"],"prob":"External or diplomatic"},
  "Prison Planet": {"th":["power","crime"],"found":["Military or defensive position"]},
  "Psionics Academy": {"th":["culture","tech"],"fac":"school"},
  "Psionics Fear": {"th":["outsiders","power"]},
  "Psionics Worship": {"th":["religion"]},
  "Quarantined World": {"th":["outsiders","secrets"],"prob":"Medical"},
  "Radioactive World": {"th":["environment"],"hz":"Radiation hot spots","prob":"Medical"},
  Refugees: {"th":["outsiders","decline"],"found":["Refuge or shelter"],"prob":"Social"},
  "Regional Hegemon": {"th":["power"]},
  "Restrictive Laws": {"th":["power"]},
  Revanchists: {"th":["war","power"]},
  Revolutionaries: {"th":["power","war"],"prob":"Political"},
  "Rigid Culture": {"th":["culture"]},
  "Rising Hegemon": {"th":["power","growth"]},
  "Ritual Combat": {"th":["war","culture"]},
  Robots: {"th":["tech","labour"]},
  "Seagoing Cities": {"th":["environment"],"form":"platform"},
  "Sealed Menace": {"th":["secrets"],"prob":"Technological"},
  "Secret Masters": {"th":["secrets","power"]},
  Sectarians: {"th":["religion","power"],"prob":"Religious"},
  "Seismic Instability": {"th":["environment"],"hz":"Earthquakes","prob":"Environmental"},
  "Shackled World": {"th":["tech","power"]},
  "Societal Despair": {"th":["decline"]},
  "Sole Supplier": {"th":["growth"],"prob":"Economic"},
  "Taboo Treasure": {"th":["secrets"]},
  "Terraform Failure": {"th":["environment","decline"],"hz":"Failing terraforming","prob":"Environmental"},
  Theocracy: {"th":["religion","power"]},
  "Tomb World": {
    th: ["decline","secrets"],
    fac: "ruinsite",
    found: ["Settlement around an existing ruin or ancient structure"],
    form: "tunnel",
  },
  "Trade Hub": {
    th: ["growth"],
    ind: ["Wholesale trade","Port services"],
    found: ["Trade crossroads","Port or transport hub"],
  },
  Tyranny: {"th":["power"],"prob":"Political"},
  "Unbraked AI": {"th":["tech","secrets"],"prob":"Technological"},
  "Urbanized Surface": {"th":["corporate","growth"]},
  Utopia: {"th":["culture","secrets"]},
  Warlords: {"th":["war","crime"],"prob":"Military"},
  Xenophiles: {"th":["outsiders"]},
  Xenophobes: {"th":["outsiders"],"prob":"External or diplomatic"},
  Zombies: {"th":["decline","environment"],"hz":"The infected","prob":"Medical"},
};

export const SOCIAL = {
  camp: ["Workers","Specialists","Security personnel","Contractors","Visitors"],
  outpost: ["Staff","Specialists","Dependants","Security personnel","Contractors","Transient traders and visitors"],
  rural: ["Farming families","Labourers","Craftsfolk","Local elite","Clergy","Servants or dependent households"],
  town: ["Founding families","Later settlers","Workers","Merchants","Officials","Craftsfolk","Migrants","Transient traders and visitors"],
  city: ["Old families","Workers","Migrants","Professionals","Officials","Elites","Poor and informal workers","Religious communities","Transient traders and visitors"],
  corporate: ["Corporate employees","Contract workers","Executives","Unregistered residents","Private security","Street traders"],
};

export const DISTRICTS = [
  {"n":"Historic core","near":"centre","use":"Mixed","theme":""},
  {"n":"Administrative","near":"centre","use":"Civic","theme":"power"},
  {"n":"Residential","near":"any","use":"Residential","theme":""},
  {"n":"Commercial","near":"centre","use":"Commercial","theme":"growth"},
  {"n":"Market","near":"centre","use":"Commercial","theme":"growth"},
  {"n":"Industrial","near":"resource","use":"Industrial","theme":"labour"},
  {"n":"Agricultural","near":"outer","use":"Agricultural","theme":""},
  {"n":"Port or waterfront","near":"water","use":"Transport","theme":"growth"},
  {"n":"Starport","near":"port","use":"Transport","theme":"tech"},
  {"n":"Military","near":"high","use":"Military","theme":"war"},
  {"n":"Religious","near":"high","use":"Religious","theme":"religion"},
  {"n":"Academic or research","near":"any","use":"Institutional","theme":"tech"},
  {"n":"Corporate","near":"centre","use":"Commercial","theme":"corporate"},
  {"n":"Entertainment","near":"any","use":"Commercial","theme":"culture"},
  {"n":"Civic","near":"centre","use":"Civic","theme":""},
  {"n":"Warehouse and logistics","near":"port","use":"Industrial","theme":""},
  {"n":"Informal settlement","near":"edge","use":"Residential","theme":"decline"},
  {"n":"Slum or neglected district","near":"low","use":"Residential","theme":"decline"},
  {"n":"Ruins or abandoned quarter","near":"edge","use":"Derelict","theme":"decline"},
  {"n":"Protected or restricted zone","near":"any","use":"Restricted","theme":"secrets"},
  {"n":"Utility and infrastructure zone","near":"outer","use":"Utility","theme":"tech"},
];

export const DISTRICT_WORDS = {
  "Historic core": ["Old Town","the Founding","First Landing","the Old Yard"],
  Administrative: ["the Hall","Charter Row","the Precinct"],
  Residential: ["Hearthside","the Terraces","Lowrows","the Blocks","Greenway"],
  Commercial: ["Exchange","the Arcade","Crossing"],
  Market: ["Marketgate","the Stalls","Fairfield"],
  Industrial: ["the Works","Foundry Side","Smokeyard","the Pits"],
  Agricultural: ["the Fields","Orchard Reach","Furrows"],
  "Port or waterfront": ["the Quays","Wharfside","the Strand"],
  Starport: ["the Field","Downport","the Apron"],
  Military: ["the Garrison","Barracks Hill","the Citadel"],
  Religious: ["Templehill","the Close","Sanctum"],
  "Academic or research": ["the Institute","Collegeside","the Labs"],
  Corporate: ["the Campus","Towers","the Enclave"],
  Entertainment: ["the Strip","Lanterns","the Pleasure Quarter"],
  Civic: ["the Commons","Assembly Square"],
  "Warehouse and logistics": ["Storeyards","the Depots","Freight Row"],
  "Informal settlement": ["the Spill","Tin Town","the Edges"],
  "Slum or neglected district": ["the Sump","Low End","the Warrens"],
  "Ruins or abandoned quarter": ["Deadside","the Hollow","the Old Works"],
  "Protected or restricted zone": ["the Fence","Zone Nine","the Quiet Ground"],
  "Utility and infrastructure zone": ["the Plant","Pumpside","the Grid"],
};

export const NB_CHARACTER = ["quiet and close-knit","crowded and loud","run-down but proud","new and half-finished","prosperous and guarded","transient and anonymous","tight-lipped","devout","rowdy after dark","tidy and watchful","industrious","faded gentility"];

export const TRANSPORT = {
  "0": ["Footpaths","Trails"],
  "1": ["Footpaths","Dirt roads","River transport"],
  "2": ["Dirt roads","Paved streets","Railways","Canals"],
  "3": ["Paved streets","Highways","Railways","Buses","Tramways"],
  "4": ["Paved streets","Grav vehicles and aerial routes","Maglev","Underground rail","Elevators and lifts"],
  "5": ["Grav vehicles and aerial routes","Maglev","Elevators and lifts","Monorails"],
};

export const POWER = {
  "0": ["Firewood and dung"],
  "1": ["Water and wind mills","Firewood"],
  "2": ["Coal or oil generators","Hydroelectric dam"],
  "3": ["Grid power","Solar fields","Fission plant"],
  "4": ["Fusion plant","Solar arrays"],
  "5": ["Pretech power core","Fusion plant"],
};

export const WATER = {
  low: ["Wells","River intake","Cisterns"],
  mid: ["Reservoir","Pumped wells","Treatment plant"],
  high: ["Atmospheric condensers","Ice mining","Closed-loop reclamation"],
};

export const PROBLEMS = [
  {"cat":"Economic","t":"The {industry} that pays for everything is earning less every season","cause":"falling prices or a poorer yield","stake":["Formal leader","Merchant","Workers"],"cons":"layoffs, debt and people leaving","res":["find a new market","cut costs and face the workers","find a richer source"]},
  {"cat":"Economic","t":"A creditor has called in the debts of {patron}","cause":"years of borrowing against future output","stake":["Patron agent","Merchant"],"cons":"the creditor may seize the {facility}","res":["repay through a risky venture","find a rival lender","expose the creditor’s fraud"]},
  {"cat":"Political","t":"The formal ruler and {actual} are openly at odds","cause":"a dispute over who really decides","stake":["Formal leader","Power broker"],"cons":"paralysis and a likely coup","res":["broker a deal","back one side","expose both"]},
  {"cat":"Political","t":"{patron} wants tighter control and has sent an inspector","cause":"falling returns or rumours of disloyalty","stake":["Patron agent","Formal leader"],"cons":"a purge or a takeover","res":["satisfy the inspector","hide the evidence","turn the inspector"]},
  {"cat":"Environmental","t":"{hazard} is getting worse and threatens {district}","cause":"a change in conditions nobody planned for","stake":["Technical specialist","Formal leader","Residents"],"cons":"loss of homes or the water supply","res":["build defences","move people","find the cause"]},
  {"cat":"Criminal","t":"{faction} has started squeezing every business in {district}","cause":"a power vacuum after an arrest or death","stake":["Crime boss","Security chief","Merchant"],"cons":"open violence in the streets","res":["strike the gang","pay them off","set rivals against them"]},
  {"cat":"Criminal","t":"Goods vanish between the {facility} and the market","cause":"organised theft with an inside helper","stake":["Security chief","Merchant"],"cons":"shortages and blame between factions","res":["catch the insider","follow the goods","set a trap"]},
  {"cat":"Military","t":"Raiders have hit the outlying settlements twice this season","cause":"hunger, a new war leader or a rival power behind them","stake":["Security chief","Formal leader"],"cons":"the outlying producers will leave","res":["hunt the raiders","buy them off","find their backer"]},
  {"cat":"Social","t":"Tension between {group} and their neighbours is boiling over","cause":"jobs, land and old insults","stake":["Community leader","Formal leader"],"cons":"riots or expulsions","res":["mediate","find the instigator","separate the groups"]},
  {"cat":"Social","t":"Workers in the {industry} are demanding safer conditions","cause":"a recent accident and a callous response","stake":["Workers","Formal leader","Patron agent"],"cons":"a strike that halts production","res":["negotiate","break the strike","prove who caused the accident"]},
  {"cat":"Religious","t":"A new preacher is pulling people away from the old faith","cause":"unmet needs and a charismatic voice","stake":["Clergy","Dissident"],"cons":"a schism with armed followers","res":["discredit the preacher","reconcile","find who funds them"]},
  {"cat":"Technological","t":"The {critical} system is failing and spare parts are not coming","cause":"age, sabotage or a broken supply chain","stake":["Technical specialist","Formal leader"],"cons":"the settlement cannot live without it","res":["improvise a fix","fetch the parts","find a replacement"]},
  {"cat":"Medical","t":"A sickness is spreading among {group}","cause":"contaminated water, a visitor or an old curse","stake":["Medic","Formal leader"],"cons":"quarantine, panic and flight","res":["find the source","bring medicine","contain it"]},
  {"cat":"Logistical","t":"The shipments of {import} are late and the reserve is running out","cause":"a broken route, a sponsor’s decision or a hijacking","stake":["Logistics chief","Patron agent"],"cons":"rationing, then collapse","res":["run the route","find a local substitute","learn why it stopped"]},
  {"cat":"External or diplomatic","t":"{neighbour} is pressing claims on land or water the settlement uses","cause":"a growing neighbour with new needs","stake":["Formal leader","Envoy"],"cons":"a border war","res":["negotiate","win allies","prove the claim false"]},
  {"cat":"External or diplomatic","t":"Locals and the settlement have fallen out over {resource}","cause":"the settlement’s expansion into land others rely on","stake":["Envoy","Community leader"],"cons":"raids or a blockade","res":["share the resource","make amends","defend the claim"]},
];

export const PROBLEM_THEME = {
  Economic: ["decline","growth","labour"],
  Political: ["power","secrets"],
  Environmental: ["environment"],
  Criminal: ["crime"],
  Military: ["war"],
  Social: ["outsiders","labour","decline"],
  Religious: ["religion"],
  Technological: ["tech"],
  Medical: ["decline","environment"],
  Logistical: [],
  "External or diplomatic": ["outsiders","war"],
};

export const NPC_ROLES = ["Formal leader","Power broker","Security chief","Merchant","Technical specialist","Medic","Clergy","Dissident","Crime boss","Patron agent","Logistics chief","Community leader","Envoy","Outsider"];

export const MOTIVES = ["wealth","security for their family","revenge for an old wrong","recognition","power over the settlement","faith","getting off this world","protecting the weak","knowledge","keeping a secret buried","the settlement’s survival","loyalty to the patron"];

export const CONCERNS = ["a debt that falls due this month","a rival who is gaining ground","a missing shipment","a sick relative","an inspection coming soon","a lie that is about to come out","a stranger asking questions","a failing machine they are responsible for","a promise they cannot keep","a vote or decision days away"];

export const ATTITUDES = ["welcoming","polite but guarded","suspicious","mercenary","hostile","curious","indifferent"];

export const RESOURCES = ["their office and its staff","money and credit","armed followers","the keys to the {facility}","secrets about the leadership","friends off-world","the trust of {group}","access to the comms","control of the supplies"];

export const THINGS = ["a manifest that does not match its cargo","a sealed case from the founding expedition","a stolen survey map of {resource}","a prototype from the {facility}","a ledger of bribes","a crate of medicine everyone wants","the deed to land in {district}","a recording of a meeting that never officially happened","an artefact dug up near the {facility}","a key-code to the {critical} controls"];

export const RUMOURS = ["{npc} is skimming from the {industry}","the {facility} is not safe and they know it","{faction} is about to make a move in {district}","the patron plans to abandon the place","there is more {resource} than anyone admits","someone died in {district} and it was hushed up","the founders found something they buried again","{neighbour} is arming","a ship is coming with something terrible aboard","the water is bad in {district}"];

export const SECRETS = ["{npc} answers to {patron} in secret","the real founding was not as the history tells it","{faction} controls the {facility} through a front","the {critical} reserve is half what the records say","a past disaster was caused deliberately","{npc} is not who they claim to be","the {resource} is nearly gone"];

export const OPPORTUNITIES = ["escort a convoy of {export} to market","investigate trouble at the {facility}","broker peace between {npc} and {npc2}","find a new source of {import}","survey land beyond {district}","recover something lost during {event}","take a contract from {faction}"];

export const PHASES = ["Founding","Survival","Consolidation","Expansion","Prosperity","Specialisation","Stagnation","Crisis","Transformation","Decline","Abandonment","Reoccupation"];

export const EVENTS = [
  {"n":"Discovery of resources","cat":"economic","w":1,"fx":{"prosperity":0.15,"growth":0.04},"need":"","trace":"a new working or district built on the find"},
  {"n":"New trade route","cat":"economic","w":1,"fx":{"prosperity":0.1,"connectivity":0.15},"need":"","trace":"a road, landing or market that dates from it"},
  {"n":"Arrival of migrants","cat":"social","w":1.2,"fx":{"popJump":0.2,"stability":-0.05},"need":"","trace":"a neighbourhood the newcomers built"},
  {"n":"Population boom","cat":"social","w":0.8,"fx":{"growth":0.05},"need":"prosperous","trace":"crowded new housing"},
  {"n":"Crop failure","cat":"disaster","w":0.8,"fx":{"popJump":-0.08,"prosperity":-0.1,"stability":-0.08},"need":"farming","trace":"a granary or store built afterwards"},
  {"n":"Epidemic","cat":"disaster","w":0.7,"fx":{"popJump":-0.15,"stability":-0.06},"need":"","trace":"a burial ground and a clinic"},
  {"n":"Fire","cat":"disaster","w":0.6,"fx":{"infra":-0.15},"need":"dense","trace":"a rebuilt quarter"},
  {"n":"Flood","cat":"disaster","w":0.5,"fx":{"infra":-0.12},"need":"water","trace":"embankments and abandoned low ground"},
  {"n":"Storm","cat":"disaster","w":0.4,"fx":{"infra":-0.08},"need":"","trace":"stronger roofs and shelters"},
  {"n":"Earthquake","cat":"disaster","w":0.4,"fx":{"infra":-0.2,"popJump":-0.03},"need":"seismic","trace":"ruined buildings left as they fell"},
  {"n":"Raid","cat":"conflict","w":0.8,"fx":{"popJump":-0.04,"stability":-0.05,"security":0.1},"need":"","trace":"walls or a watch post"},
  {"n":"War","cat":"conflict","w":0.4,"fx":{"popJump":-0.1,"prosperity":-0.15,"security":0.15},"need":"","trace":"fortifications and a memorial"},
  {"n":"Change of ruler","cat":"political","w":1.2,"fx":{"stability":-0.03},"need":"","trace":"a new seat of government"},
  {"n":"Coup or revolution","cat":"political","w":0.4,"fx":{"stability":-0.15},"need":"unstable","trace":"a faction that dates from it"},
  {"n":"Corporate takeover","cat":"political","w":0.4,"fx":{"dependence":0.15},"need":"corporate","trace":"company buildings in the old centre"},
  {"n":"Religious schism","cat":"social","w":0.4,"fx":{"stability":-0.06},"need":"religion","trace":"a second temple and a divided quarter"},
  {"n":"Technological breakthrough","cat":"economic","w":0.4,"fx":{"prosperity":0.08,"infra":0.08},"need":"tech","trace":"a workshop or lab still in use"},
  {"n":"Infrastructure construction","cat":"economic","w":1,"fx":{"infra":0.15,"connectivity":0.05},"need":"","trace":"the works that still carry the settlement"},
  {"n":"Port or route closure","cat":"economic","w":0.5,"fx":{"prosperity":-0.15,"connectivity":-0.2},"need":"connected","trace":"a disused landing or road"},
  {"n":"Resource exhaustion","cat":"economic","w":0.6,"fx":{"prosperity":-0.2,"growth":-0.03},"need":"extraction","trace":"abandoned workings"},
  {"n":"New industry","cat":"economic","w":0.7,"fx":{"prosperity":0.12},"need":"","trace":"a district built for the new trade"},
  {"n":"Contamination","cat":"disaster","w":0.3,"fx":{"popJump":-0.05,"infra":-0.05},"need":"industry","trace":"a fenced-off zone"},
  {"n":"Faction conflict","cat":"political","w":0.8,"fx":{"stability":-0.08},"need":"","trace":"a feud that still divides the streets"},
  {"n":"Discovery of ruins or alien technology","cat":"economic","w":0.3,"fx":{"prosperity":0.06},"need":"ruins","trace":"an excavation that still draws visitors"},
  {"n":"Resupply interrupted","cat":"disaster","w":0.6,"fx":{"popJump":-0.06,"dependence":-0.05,"stability":-0.08},"need":"dependent","trace":"hoarded stores and a distrust of the sponsor"},
  {"n":"Partial evacuation","cat":"disaster","w":0.15,"fx":{"popJump":-0.35},"need":"collapse","trace":"empty buildings"},
];
