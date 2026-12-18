/**
 * The Hindi name, written from the English one, without internet (the offline PC has none): a word list for the words
 * hotels and menus use most, and for every other word a phonetic spelling in Devanagari ("Paneer Tikka" → "पनीर टिक्का"),
 * which is how Indian menus write dish names anyway. It is a first draft the person checks; it never overwrites a Hindi
 * name someone typed (see HindiInput in the web app).
 */

/** Common words, as Hindi menus and hotel boards write them. Lower case keys. */
const WORDS: Record<string, string> = {
  // rooms
  room: 'रूम', rooms: 'रूम', deluxe: 'डीलक्स', super: 'सुपर', suite: 'सुइट', standard: 'स्टैंडर्ड', executive: 'एग्ज़ीक्यूटिव',
  premium: 'प्रीमियम', family: 'फ़ैमिली', double: 'डबल', single: 'सिंगल', twin: 'ट्विन', triple: 'ट्रिपल', king: 'किंग', queen: 'क्वीन',
  cottage: 'कॉटेज', villa: 'विला', dormitory: 'डॉरमिटरी', dorm: 'डॉर्म', bed: 'बेड', ac: 'एसी', non: 'नॉन', garden: 'गार्डन', view: 'व्यू',
  valley: 'वैली', mountain: 'माउंटेन', lake: 'लेक', river: 'रिवर', classic: 'क्लासिक', luxury: 'लग्ज़री', economy: 'इकॉनमी', budget: 'बजट',
  hall: 'हॉल', tent: 'टेंट', camp: 'कैंप', balcony: 'बालकनी', with: 'के साथ', and: 'और', extra: 'एक्स्ट्रा',
  // restaurant places
  restaurant: 'रेस्टोरेंट', kitchen: 'किचन', bar: 'बार', cafe: 'कैफ़े', counter: 'काउंटर', tandoor: 'तंदूर', main: 'मेन', course: 'कोर्स',
  starters: 'स्टार्टर्स', starter: 'स्टार्टर', desserts: 'डेज़र्ट', dessert: 'डेज़र्ट', beverages: 'पेय', drinks: 'ड्रिंक्स', drink: 'ड्रिंक',
  breads: 'रोटियाँ', bread: 'ब्रेड', breakfast: 'नाश्ता', lunch: 'लंच', dinner: 'डिनर', snacks: 'स्नैक्स', soups: 'सूप', soup: 'सूप',
  salad: 'सलाद', salads: 'सलाद', combo: 'कॉम्बो', thali: 'थाली', meal: 'मील', meals: 'मील', specials: 'स्पेशल', special: 'स्पेशल',
  chinese: 'चाइनीज़', indian: 'इंडियन', continental: 'कॉन्टिनेंटल', italian: 'इटालियन', south: 'साउथ', north: 'नॉर्थ', punjabi: 'पंजाबी',
  // dishes and ingredients
  paneer: 'पनीर', chicken: 'चिकन', mutton: 'मटन', fish: 'फ़िश', egg: 'अंडा', eggs: 'अंडे', prawn: 'प्रॉन', prawns: 'प्रॉन',
  veg: 'वेज', vegetable: 'सब्ज़ी', vegetables: 'सब्ज़ियाँ', mix: 'मिक्स', mixed: 'मिक्स', dal: 'दाल', daal: 'दाल', rice: 'राइस',
  jeera: 'जीरा', roti: 'रोटी', naan: 'नान', nan: 'नान', kulcha: 'कुलचा', paratha: 'पराठा', parantha: 'पराठा', puri: 'पूरी', poori: 'पूरी',
  butter: 'बटर', garlic: 'गार्लिक', cheese: 'चीज़', plain: 'प्लेन', tandoori: 'तंदूरी', masala: 'मसाला', tikka: 'टिक्का', kadai: 'कड़ाही',
  kadhai: 'कड़ाही', korma: 'कोरमा', curry: 'करी', gravy: 'ग्रेवी', dry: 'ड्राई', fried: 'फ़्राइड', fry: 'फ़्राई', chilli: 'चिली',
  chili: 'चिली', manchurian: 'मंचूरियन', noodles: 'नूडल्स', noodle: 'नूडल', hakka: 'हक्का', schezwan: 'शेज़वान', momos: 'मोमोज़',
  momo: 'मोमो', spring: 'स्प्रिंग', roll: 'रोल', rolls: 'रोल', sandwich: 'सैंडविच', burger: 'बर्गर', pizza: 'पिज़्ज़ा', pasta: 'पास्ता',
  french: 'फ़्रेंच', fries: 'फ़्राइज़', toast: 'टोस्ट', omelette: 'ऑमलेट', omelet: 'ऑमलेट', boiled: 'उबला', mushroom: 'मशरूम',
  corn: 'कॉर्न', sweet: 'स्वीट', sour: 'सॉर', hot: 'हॉट', cold: 'कोल्ड', tomato: 'टमाटर', onion: 'प्याज़', potato: 'आलू', aloo: 'आलू',
  gobi: 'गोभी', gobhi: 'गोभी', matar: 'मटर', mattar: 'मटर', palak: 'पालक', chana: 'चना', chole: 'छोले', rajma: 'राजमा', bhindi: 'भिंडी',
  baingan: 'बैंगन', methi: 'मेथी', malai: 'मलाई', kofta: 'कोफ़्ता', biryani: 'बिरयानी', pulao: 'पुलाव', khichdi: 'खिचड़ी', raita: 'रायता',
  curd: 'दही', dahi: 'दही', lassi: 'लस्सी', chaas: 'छाछ', tea: 'चाय', chai: 'चाय', coffee: 'कॉफ़ी', milk: 'दूध', water: 'पानी',
  mineral: 'मिनरल', bottle: 'बोतल', juice: 'जूस', fresh: 'फ़्रेश', lime: 'लाइम', lemon: 'नींबू', soda: 'सोडा', shake: 'शेक',
  ice: 'आइस', cream: 'क्रीम', gulab: 'गुलाब', jamun: 'जामुन', halwa: 'हलवा', kheer: 'खीर', rasgulla: 'रसगुल्ला', papad: 'पापड़',
  pickle: 'अचार', achar: 'अचार', sugar: 'चीनी', salt: 'नमक', oil: 'तेल', ghee: 'घी', flour: 'आटा', atta: 'आटा', maida: 'मैदा',
  kaju: 'काजू', katli: 'कतली', barfi: 'बर्फ़ी', jalebi: 'जलेबी', samosa: 'समोसा', pakora: 'पकोड़ा', pakoda: 'पकोड़ा', kachori: 'कचौरी',
  maggi: 'मैगी', poha: 'पोहा', upma: 'उपमा', dosa: 'डोसा', idli: 'इडली', vada: 'वड़ा', sambar: 'सांभर', uttapam: 'उत्तपम', pav: 'पाव', bhaji: 'भाजी',
  besan: 'बेसन', ginger: 'अदरक', coriander: 'धनिया', mint: 'पुदीना', pudina: 'पुदीना', chicken65: 'चिकन 65',
  // sizes
  half: 'हाफ़', full: 'फ़ुल', plate: 'प्लेट', small: 'स्मॉल', medium: 'मीडियम', large: 'लार्ज', regular: 'रेगुलर', glass: 'ग्लास',
  cup: 'कप', piece: 'पीस', pieces: 'पीस', pcs: 'पीस', kg: 'किलो', gm: 'ग्राम', gram: 'ग्राम', litre: 'लीटर', liter: 'लीटर', ml: 'मिली',
  of: 'का', the: '', new: 'न्यू', house: 'हाउस', chef: 'शेफ़', s: 'स',
};

const CONS: [string, string][] = [
  ['chh', 'छ'], ['ksh', 'क्ष'], ['shr', 'श्र'], ['ch', 'च'], ['sh', 'श'], ['kh', 'ख'], ['gh', 'घ'], ['th', 'थ'], ['dh', 'ध'], ['ph', 'फ'],
  ['bh', 'भ'], ['jh', 'झ'], ['ck', 'क'], ['qu', 'क्व'], ['k', 'क'], ['g', 'ग'], ['j', 'ज'], ['t', 'ट'], ['d', 'ड'], ['n', 'न'], ['p', 'प'],
  ['b', 'ब'], ['m', 'म'], ['y', 'य'], ['r', 'र'], ['l', 'ल'], ['v', 'व'], ['w', 'व'], ['s', 'स'], ['h', 'ह'], ['f', 'फ़'], ['z', 'ज़'],
  ['q', 'क'], ['x', 'क्स'], ['c', 'क'],
];
// [spelling, vowel letter at the start of a word, vowel sign after a consonant ('' = the consonant's own "a")]
const VOWELS: [string, string, string][] = [
  ['aa', 'आ', 'ा'], ['ai', 'ऐ', 'ै'], ['au', 'औ', 'ौ'], ['ou', 'औ', 'ौ'], ['ee', 'ई', 'ी'], ['ea', 'ई', 'ी'], ['oo', 'ऊ', 'ू'],
  ['a', 'अ', ''], ['i', 'इ', 'ि'], ['u', 'उ', 'ु'], ['e', 'ए', 'े'], ['o', 'ओ', 'ो'],
];
const VIRAMA = '्';

/** One word, phonetically (lower case, letters only). */
function spell(w: string): string {
  let out = '', i = 0, afterCons = false;
  while (i < w.length) {
    // c before e/i/y sounds like s (cel → सेल)
    if (w[i] === 'c' && /[eiy]/.test(w[i + 1] ?? '')) { if (afterCons) out += VIRAMA; out += 'स'; afterCons = true; i++; continue; }
    const v = VOWELS.find(([s]) => w.startsWith(s, i));
    if (v) {
      const [s, letter, sign] = v, end = i + s.length === w.length;
      if (afterCons) {
        // A final "a" is long in names and dishes (masala → मसाला); a final "e" after a consonant is silent (cottage → कॉटेज).
        // A final "i" or "u" is long too (gobi → गोभी, kaju → काजू).
        out += end && s === 'a' && w.length > 2 ? 'ा' : end && s === 'e' && w.length > 3 ? '' : end && s === 'i' ? 'ी' : end && s === 'u' ? 'ू' : sign;
      } else out += letter;
      afterCons = false; i += s.length; continue;
    }
    // y after a consonant at the end of a word is "ee" (curry → करी)
    if (w[i] === 'y' && afterCons && i === w.length - 1) { out += 'ी'; afterCons = false; i++; continue; }
    const c = CONS.find(([s]) => w.startsWith(s, i));
    if (!c) { out += w[i]; afterCons = false; i++; continue; }
    if (afterCons) out += VIRAMA;
    out += c[1]; afterCons = true; i += c[0].length;
  }
  return out;
}

/** The Hindi draft of an English name: word list first, then phonetic spelling. Digits and signs stay as they are. */
export function toHindi(english: string): string {
  return english.trim().split(/(\s+|[^A-Za-z\s]+)/).filter(Boolean).map(part => {
    if (!/^[A-Za-z]+$/.test(part)) return part;
    const lower = part.toLowerCase();
    if (lower in WORDS) return WORDS[lower]!;
    // An all-capital short word is an abbreviation: say its letters (AC → एसी is in the list; KOT → केओटी).
    if (part.length <= 4 && part === part.toUpperCase() && part.length > 1) return [...lower].map(ch => LETTER[ch] ?? ch).join('');
    return spell(lower);
  }).join('').replace(/\s{2,}/g, ' ').trim();
}

const LETTER: Record<string, string> = {
  a: 'ए', b: 'बी', c: 'सी', d: 'डी', e: 'ई', f: 'एफ़', g: 'जी', h: 'एच', i: 'आई', j: 'जे', k: 'के', l: 'एल', m: 'एम', n: 'एन', o: 'ओ',
  p: 'पी', q: 'क्यू', r: 'आर', s: 'एस', t: 'टी', u: 'यू', v: 'वी', w: 'डब्ल्यू', x: 'एक्स', y: 'वाई', z: 'ज़ेड',
};
