'use strict';
/* Flexible search: Arabic-aware normalisation, synonyms, typo tolerance.
   "اصلاح تكييف" / "تكيف" / "تكيييف" / "فني تكيفات" all match an AC tech. */
const STOP = new Set(['فني','فنى','اصلاح','إصلاح','صيانه','صيانة','تصليح','خدمه','خدمة','خدمات','عايز','عاوز','محتاج','ابحث','بحث','عن','في','من','الي','إلى','the','a','an','repair','service','technician','tech']);
const SYNONYMS = {
  'تكيف':'تكييف','تكيفات':'تكييف','مكيف':'تكييف','مكيفات':'تكييف','تبريد':'تكييف','ac':'تكييف','air':'تكييف','conditioning':'تكييف',
  'سباك':'سباكه','سباكين':'سباكه','plumber':'سباكه','plumbing':'سباكه',
  'كهربائي':'كهرباء','كهربا':'كهرباء','electrician':'كهرباء','electricity':'كهرباء','electrical':'كهرباء',
  'نجار':'نجاره','carpenter':'نجاره','carpentry':'نجاره',
  'نقاش':'دهان','دهانات':'دهان','بويه':'دهان','painter':'دهان','painting':'دهان',
  'مبلط':'سيراميك','بلاط':'سيراميك','رخام':'سيراميك','tiler':'سيراميك','tiling':'سيراميك',
  'حداد':'حداده','كريتال':'حداده','blacksmith':'حداده',
  'الوميتال':'الومنيوم','زجاج':'الومنيوم','aluminum':'الومنيوم','aluminium':'الومنيوم','glass':'الومنيوم',
  'اجهزه':'اجهزه منزليه','غساله':'اجهزه منزليه','تلاجه':'اجهزه منزليه','ثلاجه':'اجهزه منزليه','appliances':'اجهزه منزليه',
  'هواتف':'هواتف وحواسيب','موبايل':'هواتف وحواسيب','كمبيوتر':'هواتف وحواسيب','حواسيب':'هواتف وحواسيب','phones':'هواتف وحواسيب','computers':'هواتف وحواسيب',
  'ميكانيكي':'ميكانيكا سيارات','سيارات':'سيارات','mechanic':'ميكانيكا سيارات',
  'سمكري':'سمكره ودوكو','دوكو':'سمكره ودوكو','bodywork':'سمكره ودوكو',
  'لحام':'لحام معادن','welder':'لحام معادن','welding':'لحام معادن',
  'ترزي':'خياطه','خياط':'خياطه','tailor':'خياطه','tailoring':'خياطه',
  'منجد':'تنجيد','upholsterer':'تنجيد','upholstery':'تنجيد',
  'حلاق':'حلاقه','مصفف':'حلاقه','barber':'حلاقه'
};
function normalize(s) {
  return String(s || '').toLowerCase()
    .replace(/[\u064B-\u0652\u0670]/g, '')
    .replace(/[إأآا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/(.)\1{2,}/g, '$1$1')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ').trim();
}
function canon(word) {
  let w = word;
  if (w.startsWith('ال') && w.length > 4) w = w.slice(2);
  if (SYNONYMS[w]) return SYNONYMS[w];
  if (w.endsWith('ات') && SYNONYMS[w.slice(0, -2)]) return SYNONYMS[w.slice(0, -2)];
  return w;
}
function tokens(s, keepStop) {
  return normalize(s).split(' ').filter(Boolean)
    .filter(w => keepStop || !STOP.has(w))
    .flatMap(w => canon(w).split(' '));
}
function levenshtein(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 99;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    dp[i][j] = Math.min(dp[i-1][j] + 1, dp[i][j-1] + 1, dp[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1));
  return dp[a.length][b.length];
}
function wordScore(q, w) {
  if (q === w) return 3;
  if (q.length >= 3 && (w.includes(q) || q.includes(w))) return 2;
  const tol = q.length >= 7 ? 2 : q.length >= 4 ? 1 : 0;
  if (tol && levenshtein(q, w) <= tol) return 2;
  return 0;
}
/* Score a technician row against free text. Every meaningful query word
   must match something (exact/synonym/typo), extra words in the profile
   are fine, and one unmatched query word is forgiven when others match. */
function scoreTech(row, queryText) {
  const q = tokens(queryText);
  if (!q.length) return 1;
  const hay = tokens([row.trade, row.trade_name_ar, row.trade_name_en, row.username,
    row.full_name, row.bio, row.area, row.city, row.country].filter(Boolean).join(' '), true);
  let score = 0, matched = 0;
  for (const word of q) {
    let best = 0;
    for (const h of hay) best = Math.max(best, wordScore(word, h));
    if (best) { matched++; score += best; }
  }
  if (!matched) return 0;
  if (matched < q.length && !(q.length >= 3 && matched >= q.length - 1)) return 0;
  return score;
}
function areaMatches(area, queryText) {
  const q = tokens(queryText, true);
  if (!q.length) return true;
  const hay = tokens(area || '', true);
  return q.some(word => hay.some(h => wordScore(word, h) > 0));
}
module.exports = { normalize, tokens, scoreTech, areaMatches };
