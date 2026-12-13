// בחירת כתובת ה-API לפי הסביבה:
//   1. אם config.js הגדיר window.KDAM_CONFIG.apiBase — משתמשים בו (הכי מפורש).
//   2. מקומית (localhost / 127.0.0.1) → ה-API המקומי ב-HTTPS.
//   3. בענן → ה-API ב-Render. כתובת זו מוגדרת ב-config.js בזמן הפריסה;
//      ברירת המחדל כאן זהה לשם השירות המוגדר ב-render.yaml.
// להחלפת ה-API — עדכני את config.js בלבד. אין צורך לגעת כאן.
const API_BASE = (() => {
    const cfg = window.KDAM_CONFIG || {};
    if (cfg.apiBase) return cfg.apiBase.replace(/\/+$/, '');
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1' || host === '') {
        return 'https://localhost:7239/api';
    }
    // ברירת מחדל לענן — זהה ל-name ב-render.yaml. אם שינית את שם השירות,
    // שינוי גם כאן או ב-config.js.
    return 'https://kdamchatuna-api.onrender.com/api';
})();

/*
 * שדות תאריך — הקלדה בפורמט ישראלי DD/MM/YYYY.
 *
 * הבעיה: <input type="date"> מציג וקורא לפי שפת הדפדפן. בדפדפן אנגלי זאת
 * MM/DD/YYYY, והמשתמשת מקלידה 25/12/2026 — הדפדפן מפרש את הספרות לפי הסדר
 * שלו ומייצר תאריך שגוי (למשל 122026-02-05). לכן "אי אפשר להקליד תאריך".
 *
 * הפתרון: שדה טקסט אמיתי (ניתן להקלדה, ניתן לבחירה) שמקבל DD/MM/YYYY,
 * ומאחוריו input[type=date] מוסתר לגמרי (display:none) שמחזיק את הערך ISO.
 * כל קוד קיים קורא את ה-input המקורי דרך FormData — ולכן לא משתנה כלום.
 *
 * כל הקלדה מפורשת ידנית (DD/MM/YYYY) ומתורגמת ל-ISO; אם התאריך אינו חוקי,
 * הערך ב-input המקורי מתרוקן — כדי שלא יישלח תאריך שגוי בשקט.
 * אייקון לוח השנה שבתוך השדה פותח את הבורר המובנה (showPicker).
 */
(function enhanceDateInputs() {
    const pad2 = (n) => String(n).padStart(2, '0');

    function isoToDisplay(iso) {
        if (!iso) return '';
        const [y, m, d] = String(iso).split('-');
        if (!y || !m || !d) return '';
        return `${pad2(d)}/${pad2(m)}/${y}`;
    }

    // מפרש רצף ספרות לשלוש קבוצות יום/חודש/שנה — המקור היחיד לפרשנות.
    //
    // התצוגה בזמן הקלדה (liveFormat) והערך שנשלח (parseParts) מחליטים כאן,
    // ולכן מה שנכתב בשדה הוא בדיוק מה שנשמר.
    //
    // העיקרון: לא להחליט החלטה סופית מוקדם מדי. בוחרים את הפרשנות
    // שהחלקים הקיימים שלה סבירים — כדי שהמקלדת לא תקפוץ.
    // הקלט מגיע מלא (8 ספרות) לרוב המקרים, ואם היה לוכסן — בכלל לא
    // מגיעים לכאן (parseParts מפרק לפיו).
    //
    //   "1252026"  → 12/5/2026   (יום 12 — יום של 2 ספרות שהיום היחיד שמתאים)
    //   "5102026"  → 5/10/2026   (יום 5 — "51" אינו יום חוקי)
    //   "31122026" → 31/12/2026
    //   "05102026" → 5/10/2026   (אפס מוביל — יום של 2 ספרות)
    function splitDigits(digits) {
        const all = String(digits || '');
        const n = all.length;
        if (n === 0) return { d: '', m: '', y: '' };
        if (all[0] === '0') {
            // אפס מוביל — יום של שתי ספרות בכוונה.
            if (n === 1) return { d: all, m: '', y: '' };
            return { d: all.slice(0, 2), m: all.slice(2, 4), y: all.slice(4) };
        }
        if (n === 1) return { d: all, m: '', y: '' };

        // הפיצול נקבע פעם אחת לפי הספרות הראשונות, ונשאר קבוע.
        // שני מועמדים: יום של 2 ספרות (12/5/2026) ויום של 1 (1/25/2026).
        // הקריטריון: הספרה השלישית. אחרי "dd" —
        //   • חודש של 2 ספרות שמתחיל ב-0/1 → יום של 2 ("12" + "1…" = 12/1…)
        //   • אחרת אין חודש של 2 → יום של 1 ("1" + "25" = 1/25)
        // זו *אותה* החלטה בכל שלב — ולכן הלוכסנים לא "קופצים".
        //
        // הכרעה חייבת להישען על מה *ידוע*, לא על מה שסביר: "125" יכול להיות
        // 12/5 או 1/25 — ואילו "510" אינו יכול להיות 51/0, אז היום הוא 5.
        // לכן יום של שתי ספרות נבחר רק אם הוא יום חוקי (10–31) *ואין*
        // אפשרות שיום של ספרה אחת עם חודש של שתי ספרות יבנה תאריך חוקי.
        //   "12" → 12/5 או 1/25 — שתיהן אפשריות → לוקחים יום 12 (השכיח).
        //   "51" → 51 אינו יום → יום 5.
        //   "31" → 31 יום, 3/1? ("1?" אמנם אפשרי) → יום 31.
        //   "25" → יום 25 עד שידוע אחרת.
        let dayLen;
        const two = n >= 2 ? parseInt(all.slice(0, 2), 10) : NaN;
        const twoValid = two >= 10 && two <= 31;
        const afterDay = n >= 3 ? all[2] : '';
        if (n === 2) {
            dayLen = 2;                              // "12" — יום 12 עד שיוכרע אחרת
        } else if (!twoValid) {
            dayLen = 1;                              // "51" / "46" — הספרה השנייה בחודש
        } else if (afterDay === '0' || afterDay === '1') {
            dayLen = 2;                              // "121…" — חודש של שתי ספרות
        } else {
            // הספרה השלישית אינה 0/1 → החודש (בשתי הספרות) לא יכול לשבת
            // אחרי היום-של-שתי-ספרות. יום-של-ספרה-אחת, אם החודש שייבנה
            // ממנה חוקי (5–9 → "51"–"59" אינו חודש → נשארים ביום של 2).
            const asOne = parseInt(all.slice(1, 3), 10);
            dayLen = asOne >= 1 && asOne <= 12 && (all[1] === '0' || all[1] === '1')
                ? 1 : 2;
        }
        return {
            d: all.slice(0, dayLen),
            m: all.slice(dayLen, dayLen + 2),
            y: all.slice(dayLen + 2),
        };
    }

    // מפרק קלט תאריך לשדות יום/חודש/שנה.
    //
    // שתי דרכים, ולמה זה קריטי:
    //   1. יש לוכסנים (המשתמשת או אנחנו הוספנו) — מפרקים לפיהם: "5/22/2027"
    //      → יום 5, חודש 22 (ייפסל כחודש לא חוקי — וזה נכון, כי זה אשמת הקלדה).
    //   2. אין לוכסנים — מפרקים לפי *אורך רצועת הספרות*, לא לפי מיקום קבוע:
    //      הספרה הראשונה היא חודש (1–9) או יום (10–31), וזה מה שקובע את הגבול.
    //      כך "5222027" הוא יום 5, חודש 22 — ולא "יום 52".
    //
    // הדרך הקודמת חילקה תמיד 2/2/4, ולכן "5/22/027" הפך ליום 52 וחודש 20 —
    // ויצר תאריך פסול בשקט. גרוע מכך: שנה של 3 ספרות לא הייתה נדחית.
    function parseParts(text, opts) {
        const raw = String(text ?? '').trim();
        if (!raw) return null;

        // --- מסלול א': יש מפרידים מפורשים ---
        // מכאן מגיעים שני סוגים: מה שהמשתמשת הקלידה (DD/MM/YYYY), ומה
        // שבורר התאריכים החזיר לנו (YYYY-MM-DD). מזהים ISO לפי מבנה —
        // 4-2-2 — וממפים אותו ליום/חודש/שנה. בלי זה "2026-12-25" היה נקרא
        // כ"יום 2026".
        if (/[\/\-. ]/.test(raw)) {
            const seg = raw.split(/[\/\-. ]+/).filter(Boolean);
            if (seg.length >= 2 && seg.length <= 3) {
                const [a, b, c = ''] = seg;
                if (seg.length === 3 && a.length === 4 && b.length === 2 && c.length === 2) {
                    return { d: c, m: b, y: a, all: a + b + c, hadSeparators: true };
                }
                return { d: a, m: b, y: c, all: a + b + c, hadSeparators: true };
            }
        }

        // --- מסלול ב': ספרות בלבד ---
        let digits = raw.replace(/\D/g, '');
        if (!digits) return null;
        // שנה של 5+ ספרות — חותכים ל-4. של 3 ספרות — משאירים כמו שהיא (תיפסל ביודעין).
        if (digits.length > 8) digits = digits.slice(0, 8);

        // --- מסלול ב' + ג': ספרות בלבד ---
        // כאן מגיע קלט שנשאר בלי לוכסנים: הקלדה מהירה, הדבקה, autofill,
        // או בורר התאריכים. הפרשנות זהה לזו של התצוגה (splitDigits) —
        // כדי שלא יקרה ש"12/5/2026" מוצג אבל נשלח אחר.
        //
        // הראשון הוא הפרשנות ה"מוכרעת". רק אם היא יוצרת תאריך לא חוקי —
        // מנסים את החלופה (החלופה היא מה שגורם ל"1252027" להיות 12/5
        // ולא 1/25). אם גם היא לא חוקית — מחזירים את הפיצול המוכרע כדי
        // שה-blur יסמן שגיאה, ולא ינתב תאריך "מתוקן" בשקט.
        const decided = splitDigits(digits);
        if (partsToIso(decided)) {
            return { ...decided, all: digits, hadSeparators: false };
        }
        const alternates = [
            { d: digits.slice(0, 2), m: digits.slice(2, 4), y: digits.slice(4) },
            { d: digits.slice(0, 1), m: digits.slice(1, 3), y: digits.slice(3) },
            { d: digits.slice(0, 2), m: digits.slice(2, 3), y: digits.slice(3) },
        ];
        for (const alt of alternates) {
            if (partsToIso(alt)) return { ...alt, all: digits, hadSeparators: false };
        }
        return { ...decided, all: digits, hadSeparators: false };
    }

    // { d, m, y } → "2026-12-25", או '' אם התאריך אינו שלם/חוקי.
    // יום וחודש מקבלים 1 או 2 ספרות; שנה חייבת להיות 4 ספרות בטווח הגיוני.
    function partsToIso(p) {
        if (!p) return '';
        if (!p.d || !p.m || !p.y) return '';
        if (p.d.length > 2 || p.m.length > 2) return '';
        if (p.y.length !== 4) return '';          // שנה של 3 ספרות — לא תאריך
        const d = parseInt(p.d, 10), m = parseInt(p.m, 10), y = parseInt(p.y, 10);
        if (!Number.isFinite(d) || !Number.isFinite(m) || !Number.isFinite(y)) return '';
        if (m < 1 || m > 12 || d < 1 || d > 31) return '';
        if (y < 1900 || y > 2100) return '';      // הגנה מפני "027" וכדומה
        const dt = new Date(Date.UTC(y, m - 1, d));
        // דוחה 31/02 וכדומה
        if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return '';
        return `${y}-${pad2(m)}-${pad2(d)}`;
    }

    function displayToIso(text) {
        return partsToIso(parseParts(text));
    }

    // מפרמט חלקים תוך כדי הקלדה — *בלי* להוסיף לוכסן שני אוטומטית.
    //
    // למה? הדפדפן מוסיף את התו הבא במקום שבו הסמן נמצא. אם אנחנו מוסיפים "/"
    // בסוף בזמן הקלדה, הספרה הבאה נכנסת לפניו ("11/2" הופך "11/22"), והספרות
    // מתערבבות. לכן מוסיפים רק את הלוכסן הראשון (אחרי היום) — ושם הסמן
    // תמיד בסוף, כך שהזרימה נשמרת. הלוכסן השני נוסף ב-blur.
    function formatParts(p) {
        if (!p) return '';
        // בזמן הקלדה: ספרות בלבד, ללא לוכסנים אוטומטיים.
        // כל הוספת מפריד "תופסת" מקום וגורמת לדפדפן להכניס את התו הבא
        // במקום הלא נכון, ולכן הספרות מתערבבות. הלוכסנים מתווספים ב-blur.
        return p.d + p.m + p.y;
    }

    function enhance(input) {
        if (input.dataset.dateEnhanced === '1') return;
        // datetime-local מחזיק גם שעה — לא נוגעים, רק date.
        if (input.type !== 'date') return;
        input.dataset.dateEnhanced = '1';

        const wrapper = document.createElement('div');
        wrapper.className = 'datefield';

        const text = document.createElement('input');
        text.type = 'text';
        text.className = 'datefield-display';
        text.placeholder = 'יום/חודש/שנה  או  י״ד כסלו תשפ״ז';
        text.inputMode = 'numeric';
        text.autocomplete = 'off';
        text.dir = 'auto';
        // לא נדרש בעצמו: ה-input המקורי (שהוא זה שישלח) הוא זה שנדרש.
        // אחרת ולנטיציית HTML הייתה חוסמת שליחה של התאריך עד שהוקלד —
        // ומנעה אישור של תאריך שנבחר בבורר.
        text.required = false;
        // aria: השדה הזה הוא החלופה הנראית של ה-input המקורי
        text.setAttribute('aria-label', input.getAttribute('aria-label') || 'תאריך');

        const pickerBtn = document.createElement('button');
        pickerBtn.type = 'button';
        pickerBtn.className = 'datefield-picker';
        pickerBtn.tabIndex = -1;
        pickerBtn.setAttribute('aria-label', 'פתיחת לוח שנה');
        pickerBtn.textContent = '📅';

        // ה-input המקורי מוסתר לחלוטין — נשאר בטופס עם ה-name, ומחזיק ISO.
        input.classList.add('datefield-native');

        // קודם מכניסים wrapper במקום input, ואז מעבירים את input לתוכו.
        input.parentNode.insertBefore(wrapper, input);
        wrapper.appendChild(text);
        wrapper.appendChild(pickerBtn);
        wrapper.appendChild(input);

        // --- סנכרון דו-כיווני ---
        const pushToNative = () => {
            input.value = displayToIso(text.value);
            // מאפשר ל-app.js לדעת שהשדה השתנה (למשל לולידציה)
            input.dispatchEvent(new Event('input', { bubbles: true }));
        };

        // בונה תצוגה חיה: "5" → "5", "51" → "5/1", "510" → "5/10", "5102026" → "5/10/2026".
        //
        // הכלל: יום של 2 ספרות הוא 10–31, יום של ספרה אחת הוא 1–9.
        // לכן "51" הוא 5/1 ולא 51. מכאן גם האורך המוכרע של התאריך:
        //   יום 1 ספרה  → 7 ספרות (5/10/2026)
        //   יום 2 ספרות → 8 ספרות (12/5/2026)
        // הספרה ה-7 היא זו שמכריעה — לפני כן הלוכסן הראשון זז ימינה ושמאלה
        // בין המקרים, וזה נראה כאילו הספרות "מתערבבות".
        function liveFormat(raw) {
            const digits = raw.replace(/\D/g, '').slice(0, 8);
            if (!digits) return '';
            const { d, m, y } = splitDigits(digits);
            if (!m) return d;
            if (!y) return `${d}/${m}`;
            return `${d}/${m}/${y}`;
        }

        // המחרוזת האחרונה שהייתה בשדה לפני הקלדה.
        // ה-`input` ב-<input type="text"> כבר *אחרי* שהתו/המחיקה קרו, ולכן
        // Backspace על הלוכסן ("5/" → "5") נראה בדיוק כמו הקלדה של הספרה
        // הבאה, והדפדפן הופך אותו ל-"51". הכלל: אם מה שהוקלד אינו המשך של
        // המצב הקודם (המצב החדש אינו מתחיל במצב הקודם) — זו לא הקלדה, אלא
        // שינוי מבנה. במקרה כזה מרכיבים לפי המצב הקודם: תו שנמחק — נמחק;
        // תו שנוסף — נוסף.
        // --- המודל: רצף הספרות בלבד ---
        //
        // כל העניין הזה קיים כדי שמישהי תוכל להקליד "1252026" ולקבל 12/5/2026
        // בלי שהספרות "יתערבבו". הסיבה לשבירה הקודמת: אחרי כל הקלדה הוספנו
        // לוכסנים מחדש, והסמן נשאר במקום שהוא היה — ואז התו הבא נכנס *לפני*
        // הלוכסן ("12/5" → "12/52"). הפתרון: השדה מציג את הספרות שהוקלדו
        // (עם לוכסנים), אבל המצב האמיתי הוא רק ***רצף הספרות***. כל תו שנמחק
        // או נוסף מוחל על הרצף — לא על התצוגה — ואז התצוגה נבנית מחדש.
        // כך הספרות לא זזות, ומה שמוצג הוא תמיד מה שיישלח.
        let typed = '';
        let composing = false;
        text.addEventListener('compositionstart', () => { composing = true; });
        text.addEventListener('compositionend', () => { composing = false; });

        function render() {
            const shown = liveFormat(typed);
            text.value = shown;
            text.__lastShown = shown;
            text.setSelectionRange(shown.length, shown.length);
            const p = parseParts(typed);
            input.value = p ? partsToIso(p) : '';
            text.classList.toggle('is-invalid', !!p && typed.length >= 6 && !partsToIso(p));
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }

        // מוצא את גזרת השינוי בין המצב הקודם לנוכחי, בתצוגה — ומחיל אותה
        // על רצף הספרות. שינוי של ספרה אחת בלבד מיושם; כל דבר אחר (הדבקה,
        // בחירה וכתיבה מעליה) מחליף את הרצף לחלוטין לפי מה שכתוב בשדה.
        text.addEventListener('input', () => {
            if (composing) return;
            const shown = text.value;

            // --- מסלול עברי ---
            // אם מה שהוקלד נראה כמו תאריך עברי ("י״ד כסלו תשפ״ז", "25 כסלו 5787")
            // — לא מפרשים ספרות-ולוכסנים, אלא מפרסרים ישירות וכותבים ISO
            // לשדה הנסתר. התצוגה נשארת בדיוק מה שהוקלד (עד ה-blur, שמסדר
            // אותה לפורמט תקני) כדי שהספרות לא "יקפצו" באמצע ההקלדה.
            const hd = window.HebrewDate;
            if (hd && typeof hd.looksHebrew === 'function' && hd.looksHebrew(shown)) {
                const parsed = hd.parse(shown);
                input.value = parsed ? parsed.iso : '';
                text.__lastShown = shown;
                text.classList.toggle('is-invalid', !parsed && shown.trim().length > 4);
                input.dispatchEvent(new Event('input', { bubbles: true }));
                return;
            }

            // כמה ספרות יש בכל אחת מהמחרוזות, ואיפה ההבדל הראשון
            let i = 0;
            while (i < shown.length && i < text.__lastShown?.length
                   && shown[i] === text.__lastShown[i]) i++;

            const before = text.__lastShown;
            if (before === undefined) {
                // טעינה ראשונה — פשוט לוקחים את כל הספרות
                typed = shown.replace(/\D/g, '').slice(0, 8);
            } else {
                const isDigitChar = ch => ch >= '0' && ch <= '9';
                const delta = shown.length - before.length;

                if (delta === 1 && isDigitChar(shown[i])) {
                    // תו אחד נוסף. מוסיפים אותו במקום המתאים ברצף:
                    // סופרים כמה ספרות יש לפניו בשדה.
                    const digitIndex = shown.slice(0, i).replace(/\D/g, '').length;
                    typed = typed.slice(0, digitIndex) + shown[i] + typed.slice(digitIndex);
                } else if (delta === -1) {
                    // תו אחד נמחק. מוחקים את הספרה שנמצאת במקום הזה.
                    const digitIndex = shown.slice(0, i).replace(/\D/g, '').length;
                    typed = typed.slice(0, digitIndex) + typed.slice(digitIndex + 1);
                } else {
                    // שינוי גדול (הדבקה, בחירה וכתיבה) — לוקחים את הספרות
                    typed = shown.replace(/\D/g, '').slice(0, 8);
                }
                typed = typed.slice(0, 8);
            }

            render();
            text.__lastShown = text.value;
        });

        text.addEventListener('blur', () => {
            // תאריך עברי — מנרמלים לתצוגה התקנית 'י״ד כסלו תשפ״ז'
            const hd = window.HebrewDate;
            if (hd && hd.looksHebrew(text.value)) {
                const parsed = hd.parse(text.value);
                if (parsed) {
                    typed = parsed.iso.replaceAll('-', '');
                    input.value = parsed.iso;
                    // תצוגה: לפי ההעדפה של המשתמשת (עברי / לועזי / שתי הצורות)
                    text.value = window.KdamPrefs
                        ? window.KdamPrefs.format(parsed.iso, { withWeekday: false })
                        : hd.format(parsed.iso);
                    text.__lastShown = text.value;
                    text.classList.remove('is-invalid');
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                } else if (text.value.trim()) {
                    input.value = '';
                    text.classList.add('is-invalid');
                }
                return;
            }

            const p = parseParts(typed);
            if (!p) { text.classList.remove('is-invalid'); return; }
            const iso = partsToIso(p);
            if (iso) {
                // תאריך תקין — מוצג בפורמט הישראלי עם אפסים מובילים.
                // מרחיבים את הרצף גם למקרה של תאריך שהוקלד בספרות בודדות.
                typed = iso.replaceAll('-', '');
                text.value = isoToDisplay(iso);       // → 05/10/2026
                text.__lastShown = text.value;
                text.classList.remove('is-invalid');
            } else {
                // קלט לא שלם או לא חוקי — משאירים את מה שהוקלד (עם הלוכסנים),
                // ומסמנים שהתאריך לא תקין. לא ממציאים תאריך "מתקן".
                text.value = liveFormat(typed);
                text.__lastShown = text.value;
                text.classList.add('is-invalid');
            }
        });

        // בורר התאריכים של הדפדפן — מעדכן את שדה הטקסט
        input.addEventListener('change', () => {
            // בורר התאריכים מחזיר ערך ISO ("2026-12-25"). אם הערך שנוצר הוא
            // אותו ISO שהקלדה שלנו יצרה ("12/25/2026" של RTL) — יתעלם.
            if (input.value && input.value === partsToIso(parseParts(typed))) return;
            if (input.value) {
                typed = input.value.replaceAll('-', '');
                text.value = isoToDisplay(input.value);
                text.__lastShown = text.value;
                text.classList.remove('is-invalid');
            }
        });

        // ערך התחלתי (אם ה-HTML הגדיר value)
        if (input.value) {
            typed = input.value.replaceAll('-', '');
            text.value = isoToDisplay(input.value);
            text.__lastShown = text.value;
        }

        const openPicker = () => {
            if (typeof input.showPicker === 'function') {
                try { input.showPicker(); } catch { text.focus(); }
            } else {
                input.click();
            }
        };
        pickerBtn.addEventListener('click', (e) => { e.preventDefault(); openPicker(); });
        text.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown' && e.altKey) openPicker();
        });

        // שמירה על המצב אם הטופס מאותחל מחדש
        // קוד קיים (app.js, admin.js) קובע את הערך דרך ה-input המקורי וקורא
        // לזה. חייבים לעדכן גם את רצף הספרות — אחרת ההקלדה הבאה הייתה
        // נכתבת על גבי התאריך הקודם.
        input.__syncDisplay = () => {
            typed = (input.value || '').replace(/\D/g, '').slice(0, 8);
            // שדה ריק — מציגים ריק, ולא מפרסרים '' כעברי
            if (!input.value) {
                text.value = '';
            } else if (window.KdamPrefs) {
                text.value = window.KdamPrefs.format(input.value, { withWeekday: false });
            } else {
                text.value = isoToDisplay(input.value);
            }
            text.__lastShown = text.value;
            text.classList.remove('is-invalid');
        };
    }

    function enhanceAll(root = document) {
        root.querySelectorAll('input[type="date"]').forEach(enhance);
    }

    // מריצים אחרי שה-DOM נבנה. api.js נטען לפני app.js/admin.js, אך ה-DOM
    // טרם נבנה בזמן טעינת הסקריפט (הוא ב-body לפני </body>? לא — בסוף).
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => enhanceAll());
    } else {
        enhanceAll();
    }
    // חשיפה לשימוש עתידי (למשל אם מוסיפים שדות דינמית).
    window.enhanceDateInputs = enhanceAll;
})();

// דיאלוג אישור אסינכרוני — מחליף את confirm() הגולמי של הדפדפן.
// מחזיר Promise<boolean>. דיאלוג יחיד לכל האתר, מיישם aria-modal מעצמו.
window.confirmAction = function confirmAction({ title = 'אישור', message = '', confirmLabel = 'אישור', danger = true } = {}) {
    const dlg = document.getElementById('confirm-dialog');
    if (!dlg) return Promise.resolve(window.confirm(message || title)); // נפילה בטוחה
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-message').textContent = message;
    const okBtn = dlg.querySelector('[data-confirm-ok]');
    const cancelBtn = dlg.querySelector('[data-confirm-cancel]');
    okBtn.textContent = confirmLabel;
    okBtn.classList.toggle('btn-danger', danger);
    okBtn.classList.toggle('btn-primary', !danger);

    return new Promise(resolve => {
        const done = (value) => { cleanup(); dlg.close(); resolve(value); };
        const onOk = () => done(true);
        const onCancel = () => done(false);
        const onDialogClose = () => done(false); // Esc / לחיצה על הרקע
        function cleanup() {
            okBtn.removeEventListener('click', onOk);
            cancelBtn.removeEventListener('click', onCancel);
            dlg.removeEventListener('close', onDialogClose);
        }
        okBtn.addEventListener('click', onOk);
        cancelBtn.addEventListener('click', onCancel);
        dlg.addEventListener('close', onDialogClose);
        dlg.showModal();
        okBtn.focus();
    });
};

const Api = {
    // "הישארי מחוברת": localStorage (שורד סגירת דפדפן) לעומת sessionStorage (נמחק עם הכרטיסייה).
    // ברירת מחדל — localStorage (זכירה אמיתית). useRemember(false) מחליף ל-sessionStorage.
    _store: window.localStorage,
    useRemember(remember) {
        this._store = remember ? window.localStorage : window.sessionStorage;
    },
    // טוקן ו-user חייבים לחיות תמיד *יחד* — אם אחד מהם חסר, מצב ההתחברות פסול.
    // מחזיר את הטוקן גם אם הוא ב-sessionStorage וגם אם ב-localStorage.
    token() { return window.localStorage.getItem('kdam.token') || window.sessionStorage.getItem('kdam.token'); },
    user() {
        const raw = window.localStorage.getItem('kdam.user') || window.sessionStorage.getItem('kdam.user');
        try { return JSON.parse(raw || 'null'); } catch { return null; }
    },

    saveAuth(res) {
        // מנקים משני המאגרים לפני השמירה — כדי לא לשמור טוקן ב-store אחד,
        // ו-user ב אחר. מקור האמת היחיד הוא _store שנבחר.
        this.clearAuth();
        this._store.setItem('kdam.token', res.token);
        this._store.setItem('kdam.user', JSON.stringify(res));
    },

    clearAuth() {
        for (const store of [window.localStorage, window.sessionStorage]) {
            store.removeItem('kdam.token');
            store.removeItem('kdam.user');
        }
    },

    async request(path, options = {}) {
        const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
        if (this.token()) headers['Authorization'] = `Bearer ${this.token()}`;

        let res;
        try {
            res = await fetch(`${API_BASE}${path}`, { ...options, headers });
        } catch (networkErr) {
            // כשל רשת אמיתי (השרת כבוי, אין אינטרנט, DNS) — TypeError של fetch.
            // ממירים להודעה ברורה. (למעשה "Failed to fetch" היא חידה למשתמשת.)
            const err = new Error('אין חיבור לשרת. בדקי את האינטרנט ונסי שוב.');
            err.isNetwork = true;
            throw err;
        }

        // 401 = "טוקן פג" רק אם בכלל היה טוקן. כניסה עם סיסמה שגויה מחזירה 401
        // בלי טוקן — ואז זו שגיאה רגילה, שצריך להציג (ולא לרענן את הדף ולבלוע אותה).
        if (res.status === 401 && this.token()) {
            this.clearAuth();
            window.location.reload();
            throw new Error('פג תוקף ההתחברות');
        }

        const type = res.headers.get('content-type') || '';
        const body = type.includes('application/json') ? await res.json() : await res.text();

        if (!res.ok) {
            // הודעה ידידותית: מעדיפים את הודעת השרת (בעברית, מקצועית), ואם אין —
            // ממירים קוד סטטוס להודעה מובנת. את הקוד נשמור ב-err.status לבדיקות
            // פנימיות (409 = קונפליקט, למשל) ולא נציג אותו למשתמשת.
            const message = body?.message || this.statusMessage(res.status);
            const err = new Error(message);
            err.status = res.status;
            err.body = body;
            throw err;
        }

        return body;
    },

    // מיפוי קוד סטטוס להודעה ידידותית. רק היכן שלשרת אין הודעת JSON משלה.
    // 400/401/403/404/409/422 מגיעות לרוב עם message מהשרת — לכן לא מסתמכים על זה.
    statusMessage(s) {
        switch (s) {
            case 400: return 'הנתונים שהוזנו אינם תקינים. בדקי ונסי שוב.';
            case 401: return 'אימייל או סיסמה שגויים.';
            case 403: return 'אין הרשאה לבצע פעולה זו.';
            case 404: return 'הפריט המבוקש לא נמצא.';
            case 409: return 'הפריט השתנה בינתיים — רענני ונסי שוב.';
            case 422: return 'לא ניתן להשלים את הפעולה — בדקי את הנתונים.';
            case 429: return 'יותר מדי נסיונות. המתיני רגע ונסי שוב.';
            case 500: case 502: case 503: case 504:
                return 'תקלה זמנית בשרת. נסי שוב בעוד רגע.';
            default: return `שגיאה בלתי צפויה (${s}).`;
        }
    },

    get(p) { return this.request(p); },
    post(p, d) { return this.guard('POST', p, () => this.request(p, { method: 'POST', body: JSON.stringify(d) })); },
    patch(p, d) { return this.guard('PATCH', p, () => this.request(p, { method: 'PATCH', body: JSON.stringify(d) })); },
    delete(p) { return this.guard('DELETE', p, () => this.request(p, { method: 'DELETE' })); },

    // מגן מפני שליחה כפולה: אם אותה בקשה (method+path) כבר בדרך — מחזירים את
    // ה-Promise הקיים ולא יוצרים בקשה שנייה. כך לחיצה כפולה על "שמירה" לא
    // יוצרת שתי רשומות, ולחיצה כפילה על "קביעת פגישה" לא מכפילה.
    // לוגיקה פשוטה: אין הגנת מזהה, רק "אותו path + אותו method".
    _inflight: new Map(),
    guard(method, path, run) {
        const key = method + '|' + path;
        if (this._inflight.has(key)) return this._inflight.get(key);
        const p = run().finally(() => this._inflight.delete(key));
        this._inflight.set(key, p);
        return p;
    }
};