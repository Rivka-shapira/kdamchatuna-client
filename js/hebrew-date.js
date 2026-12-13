/*
 * המרת תאריכים עבריים ↔ לועזיים — בצד הלקוח בלבד.
 *
 * למה כאן ולא בשרת? השרת, מסד הנתונים, ה-DTO-ים והבדיקות עובדים עם
 * DateOnly לועזי (ISO: YYYY-MM-DD). התאריך העברי הוא *קלט נוח למשתמשת*
 * — "כד טבת תשפ״ז" — שמתורגם מיד ל-2027-01-01. לשרת לא מגיע שום דבר חדש,
 * ואף חוזה API לא משתנה.
 *
 * חישוב התאריך עצמו נעשה דרך Intl.DateTimeFormat עם לוח השנה העברי —
 * מנוע התאריכים של הדפדפן, ולא טבלה ידנית. כך שנות עיבור, חשוון/כסלו
 * חסרים, אדר א׳/ב׳ וכל תיקון עתידי בלוח מכוסים בלי שניחזיק אותם בעצמנו.
 *
 * חוזה המודול (נחשף כ-window.HebrewDate):
 *   toHebrew(iso)                     → { day, monthKey, year } | null
 *   fromHebrew(day, monthKey, year)   → 'YYYY-MM-DD' | null
 *   monthLabel(monthKey)              → 'טבת' / 'אדר א׳'
 *   monthNamesFor(year)               → [{ key, label }] בחודשי אותה שנה
 *   format(iso)                       → 'א׳ טבת תשפ״ז'
 *   formatNoYear(iso)                 → 'א׳ טבת'
 *   parse(text)                       → { iso, day, monthKey, year } | null
 *
 * parse מקבל:  י״ד כסלו תשפ״ז   י"ד כסלו תשפ"ז   14 כסלו 5787
 *              יד כסלו תשפז     1 טבת תשפז        כא טבת תשפ״ז
 *              טבת תשפ״ז (בלי יום → א׳ בחודש)    כא/טבת/תשפ״ז
 *              וכן שנה של 3 ספרות ("תשפז" = 5787).
 */
(function (global) {
    'use strict';

    // --- החודשים ---
    // key קבוע באנגלית; he הוא הטקסט העברי. סדר המערך הוא סדר השנה:
    // תשרי → אלול, כדי שתצוגה ובחירה יהיו בכיוון שהמשתמשת מצפה.
    const MONTHS = [
        { key: 'tishri', he: 'תשרי' },
        { key: 'heshvan', he: 'חשוון' },
        { key: 'kislev', he: 'כסלו' },
        { key: 'tevet', he: 'טבת' },
        { key: 'shevat', he: 'שבט' },
        { key: 'adar1', he: 'אדר א׳' },
        { key: 'adar2', he: 'אדר ב׳' },
        { key: 'nisan', he: 'ניסן' },
        { key: 'iyar', he: 'אייר' },
        { key: 'sivan', he: 'סיוון' },
        { key: 'tamuz', he: 'תמוז' },
        { key: 'av', he: 'אב' },
        { key: 'elul', he: 'אלול' },
    ];
    const KEYS = MONTHS.map(m => m.key);
    const LABEL = {};
    MONTHS.forEach(m => { LABEL[m.key] = m.he; });

    // --- גימטריה ---
    const ONES = ['','א','ב','ג','ד','ה','ו','ז','ח','ט'];
    const TENS = ['','י','כ','ל','מ','נ','ס','ע','פ','צ'];
    const HUNDREDS = ['','ק','ר','ש','ת'];
    const VALUE = {};
    for (let i = 1; i <= 9; i++) { VALUE[ONES[i]] = i; VALUE[TENS[i]] = i * 10; }
    for (let h = 1; h <= 4; h++) VALUE[HUNDREDS[h]] = h * 100;
    VALUE['ך'] = 20; VALUE['ם'] = 40; VALUE['ן'] = 50; VALUE['ף'] = 80; VALUE['ץ'] = 90;

    /**
     * מספר → אותיות גימטריה. 15→טו, 16→טז — לפי המסורת, ולא יה/יו.
     */
    function toGematria(n) {
        n = Math.abs(parseInt(n, 10));
        if (!n || n >= 1000) return '';
        let out = '';
        while (n >= 400) { out += 'ת'; n -= 400; }
        const h = Math.floor(n / 100);
        if (h) out += HUNDREDS[h];
        n %= 100;
        if (n === 15) return out + 'טו';
        if (n === 16) return out + 'טז';
        const t = Math.floor(n / 10);
        if (t) out += TENS[t];
        out += ONES[n % 10];
        return out;
    }

    /**
     * גימטריה → מספר. "טו"=15, "טז"=16 (גם "יה"/"יו"). "תשפ״ז"=787.
     * מחזיר NaN אם יש תו שאינו אות גימטריה.
     */
    function fromGematria(str) {
        const s = String(str || '').replace(/[״׳"'`]/g, '').replace(/[\s־\-]+/g, '');
        if (!s) return NaN;
        if (s === 'טו' || s === 'יה') return 15;
        if (s === 'טז' || s === 'יו') return 16;
        let total = 0;
        for (const ch of s) {
            if (!(ch in VALUE)) return NaN;
            total += VALUE[ch];
        }
        return total;
    }

    // --- נרמול ---
    // גרשיים, גרש, מקף ורווחים אינם חלק מהשם; אותיות סופיות מנורמלות
    // לרגילות — כדי ש"אדר א׳", "אדר א" ו"אדרא" יהיו אותו חודש.
    function normHebrew(s) {
        return String(s || '')
            .replace(/[״׳"'`]/g, '')
            .replace(/ך/g, 'כ').replace(/ם/g, 'מ').replace(/ן/g, 'נ')
            .replace(/ף/g, 'פ').replace(/ץ/g, 'צ')
            .replace(/[\s־\-]+/g, '')
            .trim();
    }

/*
 * מפרש שם חודש — בכל כתיב מקובל — ל-key פנימי או null.
 *
 * הכלל היחיד שצריך לזכור: משווים לפי *צורה קנונית*. ההשוואה נעשית מול
 * השם הקנוני (מ-MONTHS) אחרי אותו נרמול (הסרת גרשיים, אותיות סופיות
 * וכו'), ולכן "'מרחשוון" ו"'מרחשון" הם אותו חודש, וכך גם "אדר א׳" ו"אדר א".
 * אין טבלת כינויים נוספת שמתחזקת בנפרד — היא הייתה המקור לסתירות.
 */
function monthFromName(raw) {
    const n = normHebrew(raw);
    if (!n) return null;
    // "בטבת" / "לטבת" — אות שימוש שנדבקה. מסירים אותה רק אם השם עצמו
    // אינו שם חודש ("אב", "אייר" מתחילים ב-א/ב מטבעם).
    const direct = monthFromNameCore(n);
    if (direct) return direct;
    if (n.length > 2 && /^[בלה]$/.test(n[0])) return monthFromNameCore(n.slice(1));
    return null;
}

function monthFromNameCore(n) {

    // אדר: "אדר" סתמי, "אדר א", "אדר ב", "אדר 1", "אדר 2"
    const adar = /^אדר([אב12])$/.exec(n);
    if (adar) return (adar[1] === 'א' || adar[1] === '1') ? 'adar1' : 'adar2';
    if (n === 'אדר') return 'adar';

    // שם קנוני
    for (const m of MONTHS) {
        if (normHebrew(m.he) === n) return m.key;
    }

    // כתיבים מקובלים שאינם צורות של אותו שם
    const alt = {
        'מרחשוונ': 'heshvan',   // "מרחשוון" — עם ו' כפולה, ון→ונ
        'כסליו': 'kislev',
        'איר': 'iyar',          // "אייר" בכתיב חסר
    };
    return alt[n] || null;
}

/** האם שנת עברית מעוברת — מחזור 19 השנים. */
function isLeapYear(hyear) {
    const pos = ((hyear - 1) % 19) + 1;
    return [3, 6, 8, 11, 14, 17, 19].includes(pos);
}

/**
 * "אדר" סתמי הוא תמיד אדר ב׳ (בשנה פשוטה "אדר" בלבד; במעוברת אדר ב׳).
 * אדר א׳ קיים רק בשנה מעוברת — בשנה פשוטה מוחזר null, ולא תאריך מומצא.
 */
function resolveMonthKey(key, year) {
    if (key === 'adar') return 'adar2';
    if (key === 'adar1' && !isLeapYear(year)) return null;
    return KEYS.includes(key) ? key : null;
}

/** החודשים הקיימים בשנת עברית — לטופס בחירה. */
function monthNamesFor(year) {
    return MONTHS
        .filter(m => m.key !== 'adar1' || isLeapYear(year))
        .map(m => ({ key: m.key, label: m.he }));
}

function monthLabel(key) {
    return LABEL[key === 'adar' ? 'adar2' : key] || '';
}

// --- מול מנוע התאריכים של הדפדפן ---
const hebrewFmt = new Intl.DateTimeFormat('he-IL-u-ca-hebrew', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});

const pad2 = n => String(n).padStart(2, '0');

function isoFromUtc(dt) {
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function addDays(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    return isoFromUtc(new Date(Date.UTC(y, m - 1, d + n)));
}

function toUtc(iso) {
    const [y, m, d] = String(iso || '').split('-').map(Number);
    if (!y || !m || !d) return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    // תאריך שאינו קיים בלועזי (31/02) מתגלגל — ודוחים אותו.
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return dt;
}

/** 'YYYY-MM-DD' → { day, monthKey, year } עברי, או null. */
function toHebrew(iso) {
    const dt = toUtc(iso);
    if (!dt) return null;
    const parts = hebrewFmt.formatToParts(dt).reduce((a, p) => (a[p.type] = p.value, a), {});
    const day = parseInt(parts.day, 10);
    const year = parseInt(parts.year, 10);
    let key = monthFromName(parts.month);
    if (!day || !year || !key) return null;
    // Intl מחזיר "אדר" לאדר ב׳ (גם בשנה מעוברת), ו"אדר א׳" לאדר א׳.
    if (key === 'adar') key = 'adar2';
    return { day, monthKey: key, year };
}

/** { day, monthKey, year } עברי → 'YYYY-MM-DD' לועזי, או null. */
function fromHebrew(day, monthKey, year) {
    day = parseInt(day, 10);
    year = parseInt(year, 10);
    if (!day || !year) return null;
    if (year >= 100 && year < 1000) year += 5000;   // "תשפז" = 787 → 5787
    if (year < 5700 || year > 5900) return null;
    if (day < 1 || day > 30) return null;

    const resolved = resolveMonthKey(monthKey, year);
    if (!resolved) return null;

    const estimate = estimateMonthStart(resolved, year);
    if (!estimate) return null;

    // ה-1 בחודש המבוקש = אחד מהימים 1–3 של אותו חודש (ראש חודש יכול
    // לחול בשני ימים). מחפשים את *הראשון* — היום היחיד בחודש שערכו 1.
    // מחפשים בסמוך לאומדן ( בתוך ±40 יום), ולא מניחים שהאומדן מדויק:
    // בשנה חסרה/מלאה האומדן יכול לסטות יום-יומיים.
    let first = null;
    for (let i = -40; i <= 40 && !first; i++) {
        const probe = addDays(estimate, i);
        const hp = toHebrew(probe);
        if (!hp) return null;
        if (hp.year === year && hp.monthKey === resolved && hp.day === 1) first = probe;
    }
    if (!first) return null;

    const target = addDays(first, day - 1);
    const check = toHebrew(target);
    if (!check || check.day !== day || check.year !== year || check.monthKey !== resolved) return null;
    return target;
}

/** 1 תשרי של שנה עברית — לועזי. נקודת עוגן לשנה שלמה. */
function roshHashana(year) {
    const est = `${year - 3761}-09-10`;
    for (let i = -40; i <= 40; i++) {
        const iso = addDays(est, i);
        const hp = toHebrew(iso);
        if (hp && hp.day === 1 && hp.monthKey === 'tishri' && hp.year === year) return iso;
    }
    return null;
}

/** אומדן ל-1 בחודש העברי: 1 תשרי + סכום ימי החודשים שקדמו לו. */
function estimateMonthStart(monthKey, year) {
    const rh = roshHashana(year);
    if (!rh) return null;
    const idx = KEYS.indexOf(monthKey);
    if (idx < 0) return null;
    const leap = isLeapYear(year);
    // 30 יום לחודש — במכוון *ארוך* מהממוצע, כדי שהאומדן ייפול בתוך
    // החודש המבוקש או אחריו, ולא לפניו. הלולאה ב-fromHebrew הולכת אחורה
    // עד 40 יום ומאתרת את ה-1 האמיתי, ולכן כל סטייה של יום-שניים מתבטלת.
    let offset = 0;
    for (let i = 0; i < idx; i++) {
        if (KEYS[i] === 'adar1' && !leap) continue;
        offset += 30;
    }
    return addDays(rh, offset);
}

    // --- תצוגה ---

    /** 'YYYY-MM-DD' → 'א׳ טבת תשפ״ז'. */
    function format(iso) {
        const h = toHebrew(iso);
        if (!h) return '';
        return `${toGematria(h.day)}׳ ${monthLabel(h.monthKey)} ${gematriaYear(h.year)}`;
    }

    /** 'YYYY-MM-DD' → 'א׳ טבת' (לתאריך בלי שנה). */
    function formatNoYear(iso) {
        const h = toHebrew(iso);
        if (!h) return '';
        return `${toGematria(h.day)}׳ ${monthLabel(h.monthKey)}`;
    }

    /**
     * שנה עברית בגימטריה — בלי האלפים (5787 → תשפ״ז), עם גרשיים לפני
     * האות האחרונה ("תשפ״ז"), כנהוג. שנה שמסתיימת ב-5/6 מקבלת טו/טז —
     * לכן אין לחבר גרשיים בנפרד על סמך הספרה האחרונה.
     */
    function gematriaYear(year) {
        const letters = toGematria(year % 1000);
        if (letters.length < 2) return letters;
        return `${letters.slice(0, -1)}״${letters.slice(-1)}`;
    }

    /**
     * מפרש תאריך עברי שהוקלד. מחזיר { iso, day, monthKey, year } או null.
     * יום: ספרות או גימטריה (עד "ל׳"). שנה: גימטריה, או 5787 / 787.
     */
    function parse(text) {
        const raw = String(text || '').trim();
        if (!raw) return null;

        const tokens = raw
            .replace(/[,‎‏]/g, ' ')
            .split(/[\s\/.\-־]+/)
            .filter(Boolean);
        if (!tokens.length) return null;

        let dayToken = null, monthToken = null, yearToken = null;

        for (let ti = 0; ti < tokens.length; ti++) {
            const t = tokens[ti];
            // "אדר" ואחריו "א׳"/"ב׳" או "1"/"2" — שם החודש המלא הוא שני טוקנים.
            const adarNext = /^(?:אדר|אדר1|אדר2)$/.test(normHebrew(t)) && tokens[ti + 1];
            if (adarNext) {
                const sub = normHebrew(tokens[ti + 1]);
                if (/^[אב]$/.test(sub) || /^[12]$/.test(sub)) {
                    const mk = (/^(?:א|1)$/.test(sub)) ? 'adar1' : 'adar2';
                    if (monthToken !== null) return null;
                    monthToken = mk;
                    ti++;               // צורכים גם את הטוקן הבא
                    continue;
                }
            }

            const asNumber = /^\d+$/.test(t) ? parseInt(t, 10) : null;
            if (asNumber !== null) {
                // 4 ספרות, או 3 ספרות בין 700–900 → שנה
                if (t.length === 4 || (t.length === 3 && asNumber >= 700 && asNumber <= 900)) {
                    if (yearToken === null) { yearToken = asNumber; continue; }
                }
                if (monthToken === null && dayToken !== null) {
                    // 14/5/5787 — היום קיים, המספר הזה הוא החודש
                    if (asNumber >= 1 && asNumber <= 13) { monthToken = String(asNumber); continue; }
                }
                if (dayToken === null && asNumber >= 1 && asNumber <= 30) { dayToken = asNumber; continue; }
                if (monthToken === null && asNumber >= 1 && asNumber <= 13) { monthToken = String(asNumber); continue; }
                return null;
            }

            const mk = monthFromName(t);
            if (mk) {
                if (monthToken === null) { monthToken = mk; continue; }
                return null;  // שני שמות חודש — קלט לא תקין
            }

            // גימטריה: יום ("יד" = 14, "כא" = 21) או שנה ("תשפ״ז" = 787)
            const val = fromGematria(t);
            if (Number.isNaN(val)) return null;
            if (val >= 700 && yearToken === null) { yearToken = val; continue; }
            if (val >= 1 && val <= 30 && dayToken === null) { dayToken = val; continue; }
            return null;
        }

        if (yearToken === null) return null;
        let year = yearToken;
        if (year < 1000) year += 5000;
        // 5700–5900 = 1940–2140 בלועזי. שנת החתונה חייבת להיות עתידית —
        // שנה שעברה נתפסת כטעות הקלדה, לא "תאריך היסטורי".
        const nowYear = (typeof Date !== 'undefined') ? (new Date()).getUTCFullYear() : 2026;
        const minYear = nowYear + 3760;          // ≈ שנת עברית של השנה הנוכחית
        if (year < minYear || year > 5900) return null;

        let key = monthToken;
        if (!key) return null;
        if (monthToken !== null && /^\d+$/.test(String(monthToken))) {
            key = KEYS[parseInt(monthToken, 10) - 1] || null;
            if (!key) return null;
        }

        const day = dayToken === null ? 1 : dayToken;
        const iso = fromHebrew(day, key, year);
        if (!iso) return null;
        return { iso, day, monthKey: resolveMonthKey(key, year) || key, year };
    }

    /**
     * תצוגה: 'YYYY-MM-DD' → 'י״ד כסלו תשפ״ז', או '' אם אינו תאריך.
     */
    function prettyDay(iso) {
        return format(iso);
    }

    /**
     * האם הטקסט נראה כמו ניסיון להקליד תאריך עברי. משמש בשדה התאריך כדי
     * להחליט אם לנתב את הקלט לפרסור עברי — הקלדת DD/MM/YYYY נשארת לועזית.
     */
    function looksHebrew(text) {
        const raw = String(text || '').trim();
        if (!raw) return false;
        // אות עברית שאינה ספרה — סימן ודאי
        if (/[א-ת]/.test(raw.replace(/[״׳"']/g, ''))) return true;
        // "14/5/5787" — שנה של 4 ספרות שמתחילה ב-57/58/59
        const nums = raw.split(/[\s\/\-.,]+/).filter(Boolean);
        return nums.some(n => /^5[7-9]\d{2}$/.test(n));
    }

    global.HebrewDate = {
        MONTHS, toGematria, fromGematria, toHebrew, fromHebrew,
        monthFromName, monthNamesFor, monthLabel, isLeapYear,
        addDays, roshHashana, format, formatNoYear, parse, gematriaYear,
        prettyDay, looksHebrew,
    };
})(window);
