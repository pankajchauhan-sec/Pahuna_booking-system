'use strict';
/* Pahuna prototype v2: deterministic demo data. Everything (rack, tape chart, housekeeping, bills, charts) derives from this. */
// The property being used. Identity fields are set by Cynatech (console) and read-only for the client.
let HOTEL = {id:'P1', n:'Hotel Pine Ridge', legal:'Pine Ridge Hospitality LLP', city:'Mussoorie', a:'Camel’s Back Road, Mussoorie, Uttarakhand 248179', g:'05AAHFP2210L1ZH', regime:'regular', prefix:'PR', ph:'+91 135 263 0000', upi:'pineridge@okaxis', outlet:'Pine Ridge Kitchen', logo:null, checkout:'11:00',
  plan:'both', status:'active', since:'Oct 2026', renews:'31 Mar 2027', billing:'yearly', trialEnd:null, rooms:22, contact:'Mr. Negi · 98370 00001', mode:'cloud', lastSync:'Live', backup:'Today 03:00', version:'0.1.0'};
const RT = {
  STD:{n:'Standard', hi:'स्टैंडर्ड', r:{EP:2800, CP:3200, MAP:3900}},
  DLX:{n:'Deluxe', hi:'डीलक्स', r:{EP:3900, CP:4300, MAP:5000}},
  PRM:{n:'Premium valley view', hi:'प्रीमियम वैली व्यू', r:{EP:5200, CP:5600, MAP:6300}},
  STE:{n:'Suite', hi:'सुइट', r:{EP:7800, CP:8400, MAP:9200}}
};
/** Most guests a room type takes (adults + children), as set in Rooms & rates. */
const roomCap = k => ({STD:3, DLX:3, PRM:4, STE:5})[k] ?? 3;
const rtName = k => S.lang === 'hi' ? RT[k].hi : RT[k].n;
const roomGst = perNight => perNight <= 7500 ? 5 : 18; // product: effective-dated rules in packages/domain/tax
const PLAN = {EP:['Room only','सिर्फ़ कमरा'], CP:['With breakfast','नाश्ते के साथ'], MAP:['Breakfast + dinner','नाश्ता + डिनर']};

const ROOMS = [];
[['1', [['101','STD'],['102','STD'],['103','STD'],['104','STD'],['105','DLX'],['106','DLX'],['107','DLX'],['108','DLX']]],
 ['2', [['201','DLX'],['202','DLX'],['203','DLX'],['204','DLX'],['205','PRM'],['206','PRM'],['207','PRM'],['208','PRM']]],
 ['3', [['301','PRM'],['302','PRM'],['303','PRM'],['304','STE'],['305','STE'],['306','STE']]]
].forEach(([f, list]) => list.forEach(([no, type]) => ROOMS.push({no, type, floor:f})));

const HKS = [
  {id:'kamla', n:'Kamla Devi', c:'#B8505A'}, {id:'sita', n:'Sita Rawat', c:'#6A44B5'},
  {id:'raju', n:'Raju Thapa', c:'#2A5DB0'}, {id:'mohan', n:'Mohan Lal', c:'#8A5800'}
];
const hkBy = id => HKS.find(h => h.id === id);
const avatar = (h, cls = 'xs') => h ? `<span class="avatar ${cls}" style="background:${h.c}">${h.n.split(' ').map(x => x[0]).join('')}</span>` : '';

const FIRST = ['Anjali','Vikram','Priya','Arjun','Neha','Rahul','Sunita','Karan','Meera','Rohit','Deepika','Amit','Kavya','Sanjay','Pooja','Aditya','Ritu','Manish','Shreya','Gaurav','Nisha','Harsh','Isha','Varun'];
const LAST = ['Rawat','Joshi','Iyer','Kapoor','Agarwal','Bhatt','Negi','Malhotra','Sharma','Bisht','Mehta','Gupta','Reddy','Chauhan','Verma','Saxena','Thakur','Nair'];
const CITIES = ['Delhi','Gurugram','Noida','Dehradun','Chandigarh','Lucknow','Jaipur','Mumbai','Bengaluru','Meerut','Ghaziabad','Pune'];
const SOURCES = ['Walk-in','Phone','Website','Booking.com','MakeMyTrip','Agoda','Corporate'];

function buildBookings(){
  const R = mulberry(20261030), pick = a => a[Math.floor(R() * a.length)];
  const B = []; let ref = 4100;
  for (const room of ROOMS) {
    let d = -62 + Math.floor(R() * 3);
    while (d < 75) {
      const busy = d > 3 && d < 12 ? .15 : .55; // a long weekend in early Nov fills up
      d += R() < busy ? Math.floor(R() * 3) + 1 : 0;
      const len = 1 + Math.floor(R() * (R() < .2 ? 5 : 3));
      const plan = pick(['EP','CP','CP','CP','MAP']), src = pick(SOURCES), ota = ['Booking.com','MakeMyTrip','Agoda'].includes(src);
      const base = RT[room.type].r[plan], rate = ota ? Math.round(base * .92 / 10) * 10 : base;
      const name = `${pick(FIRST)} ${pick(LAST)}`;
      B.push({id:'B' + ref, ref:'PR-' + ref++, room:room.no, ci:d, co:d + len, plan, rate, src, name, phone:`9${Math.floor(100000000 + R() * 899999999)}`, city:pick(CITIES), pax:1 + Math.floor(R() * 3), status:'confirmed', paid:0});
      d += len;
    }
  }
  // Lifecycle relative to today (index 0).
  for (const b of B) {
    if (b.co <= 0) b.status = 'out';
    else if (b.ci < 0) b.status = 'inhouse';
    else if (b.ci === 0) b.status = 'confirmed';
    const total = b.rate * (b.co - b.ci) * (1 + roomGst(b.rate) / 100);
    b.paid = b.status === 'out' ? Math.round(total) : ['Booking.com','MakeMyTrip','Agoda'].includes(b.src) ? Math.round(total) : b.status === 'inhouse' ? Math.round(total * .4 / 100) * 100 : 0;
  }
  // Today: half the scheduled departures have already left (rooms now dirty); a few future bookings are tentative holds.
  B.filter(b => b.co === 0).forEach((b, i) => { b.status = i % 2 ? 'out' : 'inhouse'; b.leftAt = i % 2 ? ['09:40','10:15','10:52','11:20'][i % 4] : null; });
  B.filter(b => b.ci > 2 && b.ci < 20).forEach((b, i) => { if (i % 9 === 0) { b.status = 'hold'; b.holdUntil = b.ci > 6 ? '2 Nov, 6:00 pm' : '31 Oct, 12:00 pm'; } });
  return B;
}

const DATA = {};
// The real price list, read once from pahuna.cynatech.in/api/site/prices (the cloud console's Plans & pricing).
let LIVE_PRICES = null;
if (location.protocol.startsWith('http')) fetch('/api/site/prices', {headers:{accept:'application/json'}}).then(r => r.ok ? r.json() : null).then(d => {
  if (!d?.prices?.length) return;
  LIVE_PRICES = {};
  for (const p of d.prices) LIVE_PRICES[p.plan] = {m: p.monthlyPaise / 100, y: p.monthlyPaise / 100 * p.yearlyMonths};
  if (DATA.prices) { DATA.prices = structuredClone(LIVE_PRICES); try { render(); } catch { /* not drawn yet */ } }
}).catch(() => {});
const gstCheckChar = s14 => { const A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; let t2 = 0; for (let i = 0; i < 14; i++) { const p = A.indexOf(s14[i]) * (i % 2 ? 2 : 1); t2 += Math.floor(p / 36) + (p % 36); } return A[(36 - (t2 % 36)) % 36]; };
function seedAll(){
  DATA.props = [HOTEL,
    {id:'P2', n:'Ganga View Homestay', legal:'Ritu Bhatt (Proprietor)', city:'Rishikesh', a:'Tapovan, Rishikesh, Uttarakhand 249192', g:'', regime:'unregistered', prefix:'GV', ph:'+91 94120 55550', upi:'gangaview@okhdfc', outlet:'', logo:null, checkout:'10:00', plan:'rooms', status:'trial', since:'27 Oct 2026', renews:'', billing:'monthly', trialEnd:4, rooms:6, contact:'Ritu Bhatt · 94120 55550', mode:'local', lastSync:'2 h ago', backup:'Today 07:10', version:'0.1.0'},
    {id:'P3', n:'Doon Dhaba & Café', legal:'Doon Foods Pvt Ltd', city:'Dehradun', a:'Rajpur Road, Dehradun, Uttarakhand 248001', g:'05AAECD4471K1Z' , regime:'regular', prefix:'DD', ph:'+91 135 274 1100', upi:'doondhaba@okicici', outlet:'Doon Dhaba', logo:null, checkout:'', plan:'rest', status:'active', since:'Aug 2026', renews:'31 Jul 2027', billing:'yearly', trialEnd:null, rooms:0, contact:'Aman Chauhan · 98970 41100', mode:'cloud', lastSync:'Live', backup:'Today 03:00', version:'0.1.0'},
    {id:'P4', n:'Himalayan Nest B&B', legal:'Himalayan Nest Stays', city:'Chopta', a:'Chopta–Tungnath Road, Rudraprayag, Uttarakhand 246419', g:'', regime:'unregistered', prefix:'HN', ph:'+91 70170 22220', upi:'hnest@okaxis', outlet:'Nest Kitchen', logo:null, checkout:'10:00', plan:'both', status:'expired', since:'18 Oct 2026', renews:'', billing:'monthly', trialEnd:-5, rooms:8, contact:'Deepak Rana · 70170 22220', mode:'local', lastSync:'4 days ago', backup:'26 Oct 23:00', version:'0.0.9'}];
  // Subscription prices (₹, excl. GST; D-10): the live console's Plans & pricing when the website can reach it
  // (LIVE_PRICES, above), else the same defaults as the cloud. A year is 10 months: 2 months free.
  DATA.prices = LIVE_PRICES ? structuredClone(LIVE_PRICES) : {rooms:{m:699, y:6990}, rest:{m:799, y:7990}, both:{m:1099, y:10990}};
  DATA.requests = [
    {id:'Q1', prop:'P3', kind:'identity', text:'Please change our legal name to Doon Foods & Hospitality Pvt Ltd from 1 Nov.', when:'Today 10:12', status:'open'},
    {id:'Q2', prop:'P2', kind:'upgrade', text:'Wants to add Restaurant (they serve breakfast and dinner to guests).', when:'Yesterday 18:30', status:'open'}];
  // Raised by the cloud at activation/renewal (see packages/db/migrations/0004). Offline PCs send theirs with the next renewal.
  DATA.licenceAlerts = [
    {id:'A4', prop:'P2', kind:'reuse_attempt', when:'Today 11:42', device:'DESKTOP-7Q2K', ip:'49.36.x.x (Jio, Haridwar)', activeOn:'RECEPTION-PC', status:'open'},
    {id:'A3', prop:'P4', kind:'tamper_reported', what:'licence_tampered', when:'Today 09:05', device:'NEST-LAPTOP', status:'open'},
    {id:'A2', prop:null, kind:'unknown_key', when:'Yesterday 22:17', device:'USER-PC', ip:'103.21.x.x', tries:7, status:'open'},
    {id:'A1', prop:'P2', kind:'clock_wrong', when:'Yesterday 08:30', device:'RECEPTION-PC', pcTime:'1 Jan 2030, 08:30', status:'open'}];
  DATA.props[2].g += gstCheckChar(DATA.props[2].g);
  DATA.bookings = buildBookings();
  markForeign(); // before the bills, so invoices carry the same names
  // Out-of-order room: one with nothing booked today or tomorrow, so the demo never contradicts itself.
  const oooRoom = ROOMS.slice().reverse().find(r => !DATA.bookings.some(b => b.room === r.no && b.co >= 0 && b.ci <= 1)) || ROOMS[ROOMS.length - 1];
  DATA.ooo = {[oooRoom.no]:'Geyser leaking. Plumber coming at 2 pm.'};
  DATA.hk = {};
  // Rooms whose guest left today need cleaning. A few stayovers get daily service.
  DATA.bookings.filter(b => b.co === 0 && b.status === 'out').forEach(b => { DATA.hk[b.room] = {state:'dirty', why:'departure'}; });
  DATA.bookings.filter(b => b.status === 'inhouse' && b.co > 0).slice(0, 4).forEach(b => { DATA.hk[b.room] = {state:'service', why:'stayover'}; });
  const dirtyRooms = Object.keys(DATA.hk).filter(r => DATA.hk[r].state === 'dirty');
  const dueouts = DATA.bookings.filter(b => b.co === 0 && b.status === 'inhouse').map(b => b.room);
  if (dirtyRooms[0]) Object.assign(DATA.hk[dirtyRooms[0]], {who:'kamla', phase:'cleaning', since:Date.now() - 18 * 60000});
  if (dirtyRooms[1]) Object.assign(DATA.hk[dirtyRooms[1]], {who:'raju', phase:'queued'});
  if (dueouts[0]) DATA.hk[dueouts[0]] = {state:'pending', why:'departure', who:'sita', phase:'after'};
  if (dueouts[1]) DATA.hk[dueouts[1]] = {state:'pending', why:'departure', who:'kamla', phase:'after'};

  DATA.menu = buildMenu();
  DATA.tables = [...Array.from({length:12}, (_, i) => ({id:'T' + (i + 1), area:'Restaurant', seats:[2,4,4,6][i % 4]})), ...Array.from({length:6}, (_, i) => ({id:'T' + (i + 13), area:'Terrace', seats:4}))];
  DATA.orders = []; DATA.kots = []; DATA.kotNo = 142; DATA.billNo = 2318; DATA.invNo = 412;
  seedOrders();
  DATA.customers = {'9837012345':{name:'Anjali Rawat', visits:6, spent:8420, points:168, last:'12 Oct'}, '9810055210':{name:'Rakesh Mehta', visits:2, spent:2310, points:46, last:'3 Sep'}};
  DATA.bills = buildBills();
}

function buildMenu(){
  const M = [
    ['Starters','S', [['Paneer tikka','पनीर टिक्का',320,1,'T'],['Hara bhara kebab','हरा भरा कबाब',260,1,'K'],['Chicken tikka','चिकन टिक्का',380,0,'T'],['Veg spring roll','वेज स्प्रिंग रोल',240,1,'K'],['Fish amritsari','फ़िश अमृतसरी',420,0,'K'],['Crispy corn','क्रिस्पी कॉर्न',220,1,'K']]],
    ['Tandoor','T', [['Tandoori chicken (half)','तंदूरी चिकन (हाफ़)',360,0,'T'],['Malai soya chaap','मलाई सोया चाप',300,1,'T'],['Mutton seekh kebab','मटन सीख कबाब',460,0,'T'],['Tandoori aloo','तंदूरी आलू',240,1,'T']]],
    ['Main course','M', [['Dal makhani','दाल मखनी',280,1,'K'],['Paneer butter masala','पनीर बटर मसाला',340,1,'K'],['Kadhai chicken','कड़ाही चिकन',390,0,'K'],['Pahadi aloo','पहाड़ी आलू',220,1,'K'],['Kafuli (Garhwali greens)','काफुली',260,1,'K'],['Mutton rogan josh','मटन रोगन जोश',480,0,'K'],['Mix veg','मिक्स वेज',240,1,'K']]],
    ['Breads','B', [['Butter naan','बटर नान',70,1,'T'],['Tandoori roti','तंदूरी रोटी',30,1,'T'],['Laccha paratha','लच्छा पराठा',70,1,'T'],['Garlic naan','गार्लिक नान',90,1,'T'],['Mandua roti','मंडुआ रोटी',50,1,'T']]],
    ['Rice','R', [['Jeera rice','जीरा राइस',180,1,'K'],['Veg biryani','वेज बिरयानी',280,1,'K'],['Chicken biryani','चिकन बिरयानी',360,0,'K'],['Steamed rice','सादा चावल',140,1,'K']]],
    ['Beverages','V', [['Masala chai','मसाला चाय',40,1,'B'],['Filter coffee','फ़िल्टर कॉफ़ी',80,1,'B'],['Buransh juice','बुरांश जूस',120,1,'B'],['Fresh lime soda','फ़्रेश लाइम सोडा',90,1,'B'],['Lassi','लस्सी',110,1,'B'],['Mineral water','मिनरल वॉटर',30,1,'B']]],
    ['Desserts','D', [['Gulab jamun (2)','गुलाब जामुन (2)',120,1,'K'],['Bal mithai','बाल मिठाई',150,1,'K'],['Ice cream','आइसक्रीम',130,1,'K']]]
  ];
  const items = [];
  M.forEach(([cat, pre, list]) => list.forEach(([n, hi, price, veg, st], i) => items.push({id:pre + (i + 1), code:pre + (i + 1), cat, n, hi, price, veg:!!veg, st, oos:false})));
  items.find(x => x.n === 'Mutton rogan josh').oos = true;
  return items;
}
const itemById = id => DATA.menu.find(x => x.id === id);
const itemName = it => S.lang === 'hi' ? it.hi : it.n;
const STATIONS = {K:['Kitchen','किचन'], T:['Tandoor','तंदूर'], B:['Bar & beverages','बार और पेय']};
const MODIFIERS = ['No onion','No garlic','Less spicy','Extra spicy','Jain','Less oil','Extra butter','Pack separately'];
const WAITERS = ['Sunil','Deepak','Manoj'];

function seedOrders(){
  const now = Date.now();
  const mk = (table, items, waiter, mins, status = 'running', covers = 2) => {
    const o = {id:'O' + (DATA.orders.length + 1), type:'dine', table, waiter, covers, items:[], opened:now - mins * 60000, status, cust:null, disc:0};
    items.forEach(([id, q, note]) => o.items.push({id, q, note:note || '', kot:null}));
    // Everything already sent to kitchen, grouped by station.
    const byStation = {};
    o.items.forEach(l => { const st = itemById(l.id).st; (byStation[st] = byStation[st] || []).push(l); });
    Object.entries(byStation).forEach(([st, lines]) => {
      const no = DATA.kotNo++; lines.forEach(l => l.kot = no);
      DATA.kots.push({no, st, label:table, order:o.id, at:now - (mins - 1) * 60000, items:lines.map(l => ({id:l.id, q:l.q, note:l.note, done:mins > 25})), bumped:mins > 30});
    });
    DATA.orders.push(o); return o;
  };
  mk('T3', [['S1',1,'Less spicy'],['M1',1],['B1',4],['V1',2]], 'Sunil', 22, 'running', 3);
  mk('T5', [['T1',1],['M2',1],['B3',3],['R1',1],['D1',2]], 'Deepak', 48, 'printed', 4);
  mk('T8', [['S3',1],['V3',2]], 'Sunil', 6, 'running', 2);
  mk('T11', [['M5',1],['B5',4],['V1',2]], 'Manoj', 13, 'running', 2);
  mk('T14', [['S2',2],['M3',1,'No onion'],['B4',3],['V4',3]], 'Manoj', 31, 'running', 4);
}

function buildBills(){
  const R = mulberry(777), bills = [];
  // Room invoices for stays that ended in the last 45 days.
  DATA.bookings.filter(b => b.status === 'out' && b.co > -45).forEach(b => {
    const n = b.co - b.ci, base = b.rate * n, g = roomGst(b.rate), tax = Math.round(base * g) / 100;
    const extras = R() < .35 ? [{d:'Restaurant bills posted to room', sac:'996331', amt:400 + Math.round(R() * 1600 / 10) * 10, g:5}] : [];
    const extraTax = sum(extras, e => e.amt * e.g / 100);
    const total = Math.round(base + tax + sum(extras, e => e.amt) + extraTax);
    const mode = ['Booking.com','MakeMyTrip','Agoda'].includes(b.src) ? 'OTA prepaid' : b.src === 'Corporate' ? 'Company credit' : ['UPI','UPI','Card','Cash'][Math.floor(R() * 4)];
    bills.push({id:'I' + b.id, kind:'room', no:`PR/26-27/${String(DATA.invNo++).padStart(4, '0')}`, day:b.co, time:`${10 + Math.floor(R() * 2)}:${String(Math.floor(R() * 60)).padStart(2, '0')}`, who:b.name, room:b.room, booking:b.id, lines:[{d:`Room ${b.room}, ${RT[ROOMS.find(r => r.no === b.room).type].n}, ${PLAN[b.plan][0].toLowerCase()}`, sac:'996311', qty:n, rate:b.rate, amt:base, g}, ...extras.map(e => ({d:e.d, sac:e.sac, qty:1, rate:e.amt, amt:e.amt, g:e.g}))], total, mode, status: mode === 'Company credit' && b.co > -20 ? 'due' : 'paid', gstin: b.src === 'Corporate' ? '07AABCU9603R1ZM' : ''});
  });
  // Restaurant bills: busier on weekends, lunch and dinner peaks.
  for (let d = -44; d <= 0; d++) {
    const wd = dateOf(d).getDay(), n = (wd === 0 || wd === 6 ? 22 : 13) + Math.floor(R() * 7) - (d === 0 ? 8 : 0);
    for (let k = 0; k < n; k++) {
      const hr = R() < .42 ? 12 + Math.floor(R() * 3) : R() < .8 ? 19 + Math.floor(R() * 4) : 8 + Math.floor(R() * 3);
      const lines = []; const cnt = 2 + Math.floor(R() * 5);
      for (let j = 0; j < cnt; j++) { const it = DATA.menu[Math.floor(R() * DATA.menu.length)]; const ex = lines.find(l => l.id === it.id); if (ex) ex.q++; else lines.push({id:it.id, q:1 + (R() < .3 ? 1 : 0)}); }
      const sub = sum(lines, l => itemById(l.id).price * l.q), disc = R() < .08 ? Math.round(sub * .1) : 0, tax = Math.round((sub - disc) * 5) / 100;
      const type = R() < .7 ? 'dine' : R() < .6 ? 'room' : 'take';
      const mode = type === 'room' ? 'Post to room' : ['UPI','UPI','UPI','Cash','Cash','Card'][Math.floor(R() * 6)];
      bills.push({id:'R' + d + '_' + k, kind:'rest', no:`R/26-27/${String(DATA.billNo++).padStart(4, '0')}`, day:d, time:`${String(hr).padStart(2, '0')}:${String(Math.floor(R() * 60)).padStart(2, '0')}`, hour:hr, who: type === 'dine' ? 'Table ' + (1 + Math.floor(R() * 18)) : type === 'room' ? 'Room ' + ROOMS[Math.floor(R() * ROOMS.length)].no : 'Takeaway', items:lines, sub, disc, total:Math.round(sub - disc + tax), mode, status:'paid', waiter:WAITERS[Math.floor(R() * 3)]});
    }
  }
  return bills.sort((a, b) => b.day - a.day || b.time.localeCompare(a.time));
}

/* ---------- derived room state for today ---------- */
function roomState(no){
  const hk = DATA.hk[no];
  if (DATA.ooo[no]) return {s:'ooo', hk};
  const inh = DATA.bookings.find(b => b.room === no && b.status === 'inhouse');
  if (inh) return {s: inh.co === 0 ? 'dueout' : 'occ', b:inh, hk};
  const arr = DATA.bookings.find(b => b.room === no && b.ci === 0 && b.status === 'confirmed');
  if (arr) return {s:'arr', b:arr, hk, notClean: hk && hk.state === 'dirty'};
  if (hk && hk.state === 'dirty') return {s:'dirty', hk, left:DATA.bookings.find(b => b.room === no && b.co === 0 && b.status === 'out')};
  return {s:'vac', hk};
}
const STATUS = {vac:['Ready','check'], occ:['Occupied','user'], dueout:['Leaving today','out'], arr:['Arriving today','in'], dirty:['Needs cleaning','clean'], ooo:['Out of order','wrench']};
function folioOf(b){
  const n = b.co - b.ci, base = b.rate * n, g = roomGst(b.rate), tax = Math.round(base * g) / 100;
  const extras = b.extras || [], ex = sum(extras, e => e.amt), exTax = sum(extras, e => e.amt * e.g / 100);
  const total = Math.round(base + tax + ex + exTax);
  return {n, base, g, tax, extras, total, paid:b.paid, bal: total - b.paid};
}

/* ---------- guests, IDs and registers (Guests, Registers, Owner, Reports pages) ---------- */
const hashOf = s => [...String(s)].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 7);
const FEMALE = new Set(['Anjali','Priya','Neha','Sunita','Meera','Deepika','Kavya','Pooja','Ritu','Shreya','Nisha','Isha','Emma','Pema']);
const FATHERS = ['Ramesh','Suresh','Mahesh','Rajendra','Dinesh','Harish','Mohan','Prakash','Jagdish','Naresh','Vinod','Ashok'];
const STREETS = ['Rajpur Road','Sector 21','Civil Lines','Model Town','MG Road','Shastri Nagar','Indira Colony','Saket','Vasant Vihar','Gandhi Nagar'];
const PURPOSES = {tourism:['Tourism','पर्यटन'], pilgrimage:['Pilgrimage','तीर्थ यात्रा'], business:['Business','व्यापार'], family:['Family / wedding','परिवार / शादी']};
// Three foreign guests (Form C): two in the hotel now, one who has left. Their bookings get foreign names.
const FOREIGN = [
  {name:'Emma Clarke', nat:'GBR', country:'United Kingdom', countryHi:'यूनाइटेड किंगडम', passport:'543218876', visa:'IN7731905', visaType:'e-Tourist', from:'London, United Kingdom', next:'Rishikesh', abroad:'14 Elm Grove, Bristol BS8 1AB, United Kingdom', port:'Delhi (IGI Airport)', born:'14/03/1990', g:'Female'},
  {name:'Lukas Weber', nat:'DEU', country:'Germany', countryHi:'जर्मनी', passport:'C4F7K2R91', visa:'IN6620417', visaType:'Tourist', from:'Munich, Germany', next:'Nainital', abroad:'Lindwurmstraße 88, 80337 München, Germany', port:'Delhi (IGI Airport)', born:'02/11/1986', g:'Male'},
  {name:'Pema Lhamo', nat:'BTN', country:'Bhutan', countryHi:'भूटान', passport:'BP0417733', visa:'', visaType:'', from:'Thimphu, Bhutan', next:'Delhi', abroad:'Changangkha, Thimphu, Bhutan', port:'Jaigaon (land)', born:'21/06/1994', g:'Female'}
];
function markForeign(){
  const used = new Set();
  const pick = f => { const b = DATA.bookings.find(f) || null; if (b) used.add(b.id); return b; };
  const emma = pick(b => b.status === 'inhouse' && b.ci === -1 && b.co > 0);
  const lukas = pick(b => b.status === 'inhouse' && b.ci <= -2 && b.co > 0 && !used.has(b.id));
  const pema = pick(b => b.status === 'out' && b.co < 0 && b.co > -12 && !used.has(b.id));
  [[emma, 0, 'pending'], [lukas, 1, 'pending'], [pema, 2, 'submitted']].forEach(([b, i, st]) => { if (!b) return; const f = FOREIGN[i]; b.name = f.name; b.foreign = {...f, status:st, ref: st === 'submitted' ? 'FRRO/UK/2026/118842' : '', by: st === 'submitted' ? 'Ramesh Thapa' : ''}; b.city = f.from.split(',')[0]; b.src = 'Website'; });
}
function seedGuests(){
  const G = {};
  const timeOf = (seed, lo, hi) => { const h = hashOf(seed), hr = lo + h % (hi - lo); return `${String(hr).padStart(2, '0')}:${String((h >>> 5) % 60).padStart(2, '0')}`; };
  DATA.bookings.filter(b => b.ci <= 0 && ['inhouse', 'out'].includes(b.status)).forEach(b => { // people who have stayed
    const k = b.name, h = hashOf(k), [first, last] = k.split(' ');
    const g = G[k] ??= {id:'G' + (Object.keys(G).length + 1), name:k, phone:b.phone, city:b.city, nat:b.foreign?.nat || 'IND', foreign:b.foreign || null,
      gender: FEMALE.has(first) ? 'F' : 'M', birthYear: b.foreign ? +b.foreign.born.slice(-4) : 1962 + h % 40,
      careOf: b.foreign ? '' : `${FEMALE.has(first) ? (h % 3 === 0 ? 'W/O' : 'D/O') : 'S/O'}: ${FATHERS[h % FATHERS.length]} ${last}`,
      address: b.foreign ? b.foreign.abroad : `${1 + h % 240}, ${STREETS[(h >>> 3) % STREETS.length]}, ${b.city}`,
      idType: b.foreign ? 'passport' : (h % 9 === 0 ? 'driving_licence' : 'aadhaar'),
      masked: b.foreign ? 'X'.repeat(b.foreign.passport.length - 4) + b.foreign.passport.slice(-4) : h % 9 === 0 ? `XXXXXXXXXXX${String(1000 + h % 9000)}` : `XXXX XXXX ${String(1000 + (h >>> 4) % 9000)}`,
      verifier: b.foreign ? 'mrz' : h % 9 === 0 ? '' : h % 3 ? 'qr' : 'typed', marketing: h % 4 === 0, stays:[]};
    const purpose = b.src === 'Corporate' ? 'business' : ['tourism','tourism','pilgrimage','family'][h % 4];
    g.stays.push({b, ref:b.ref, room:b.room, ci:b.ci, co:b.co, status:b.status, purpose, inTime: timeOf(b.id, 11, 21), outTime: b.status === 'out' ? (b.leftAt || timeOf(b.id + 'o', 8, 12)) : null,
      comingFrom: b.foreign ? b.foreign.from.split(',')[0] : b.city, goingTo: b.foreign ? b.foreign.next : b.city});
    if (b.pax > 1 && !b.foreign) { // the guest's spouse is on the register too
      const sp = (FEMALE.has(first) ? ['Rahul','Amit','Sanjay','Varun','Manish'] : ['Priya','Neha','Meera','Pooja','Ritu'])[h % 5] + ' ' + last;
      b.with = b.with || {name:sp, gender: FEMALE.has(first) ? 'M' : 'F', birthYear: g.birthYear + (h % 5) - 2, masked:`XXXX XXXX ${String(1000 + (h >>> 7) % 9000)}`};
    }
  });
  Object.values(G).forEach(g => { g.stays.sort((a, b) => b.ci - a.ci); g.inHouse = g.stays.some(s => s.status === 'inhouse'); g.last = g.stays[0].ci; });
  DATA.guests = Object.values(G).sort((a, b) => b.last - a.last || a.name.localeCompare(b.name));
}
seedAll(); // after the guest helpers above: seedAll uses markForeign
seedGuests();

/* Access: each client has its own web address (<slug>.cynatech.in); local installs are activated with a key from Cynatech. */
const DEMO_PW = 'Pahuna@2026';
[['P1', 'pineridge', 'negi@pineridge.in', '9837000001'], ['P2', 'gangaview', 'ritu.bhatt@gmail.com', '9412055550'],
 ['P3', 'doondhaba', 'aman@doondhaba.com', '9897041100'], ['P4', 'himalayannest', 'deepak@himalayannest.in', '7017022220']].forEach(([id, slug, email, mobile]) => {
  const p = DATA.props.find(x => x.id === id);
  Object.assign(p, {slug, email, mobile, key: p.mode === 'local' ? makeKey(id) : '', activated: id !== 'P2', device: id === 'P4' ? 'RECEPTION-PC · activated 18 Oct' : ''});
});
// Staff are added and removed by the client's owner (Admin → Staff & access). Housekeepers use the Pahuna Staff phone app.
DATA.staff = [
  {id:'pooja', n:'Pooja Negi', mobile:'9837010000', role:'manager', status:'active', pin:true, last:'Today 18:20', c:'#B4307D'},
  {id:'ramesh', n:'Ramesh Thapa', mobile:'9837010001', role:'frontdesk', status:'active', pin:true, last:'Now', c:'#4A40C9'},
  {id:'sunil', n:'Sunil Rana', mobile:'9837010002', role:'captain', status:'active', pin:true, last:'Today 19:05', c:'#0E7490'},
  {id:'bhupen', n:'Bhupen Bisht', mobile:'9837010003', role:'kitchen', status:'active', pin:false, last:'Today 19:30', c:'#8A5800'},
  {id:'meena', n:'Meena Rawat', mobile:'9837010004', role:'hksup', status:'active', pin:false, last:'Today 17:45', c:'#127A52'},
  ...HKS.map((h, i) => ({id:h.id, n:h.n, mobile:'983701001' + (i + 5), role:'housekeeper', status:'active', pin:false, last:['Now', 'Today 16:10', 'Today 18:02', 'Yesterday'][i], c:h.c})),
  {id:'gopal', n:'Gopal Singh', mobile:'9837010099', role:'captain', status:'removed', pin:false, last:'12 Oct', c:'#5F677A', removed:'12 Oct 2026 by Mr. Negi · Left the job'}
];
