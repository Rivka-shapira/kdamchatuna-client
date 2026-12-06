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

    // מפרק כל קלט תאריך לפי *ספירת הספרות הכוללת* — לא לפי מיקום הלוכסנים.
    // זו הדרך היחידה שבה הקלדה זורמת לא נשברת: המשתמשת מקלידה "112" ואז "2026",
    // והספרות ממשיכות להצטבר ל-DD, MM, YYYY לפי הסדר.
    //   "25/12/2026" → 25122026 → { d:'25', m:'12', y:'2026' }
    //   "25122026"   → 25122026 → זהה
    //   "112"        → 112      → { d:'11', m:'2', y:'' }
    // מיליוןף ספרות מעבר ל-8 — נחתכות.
    function parseParts(text) {
        const digits = String(text).replace(/\D/g, '').slice(0, 8);
        if (!digits) return null;
        // כל הספרות נשמרות ב-digitsOrdered — כדי שפורמט התצוגה לא יאבד אותן
        return {
            d: digits.slice(0, 2),
            m: digits.slice(2, 4),
            y: digits.slice(4, 8),
            all: digits,
        };
    }

    // { d, m, y } → "2026-12-25", או '' אם התאריך אינו שלם/חוקי.
    function partsToIso(p) {
        if (!p || p.d.length !== 2 || p.m.length !== 2 || p.y.length !== 4) return '';
        const d = parseInt(p.d, 10), m = parseInt(p.m, 10), y = parseInt(p.y, 10);
        if (m < 1 || m > 12 || d < 1 || d > 31) return '';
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
        text.placeholder = 'יום/חודש/שנה';
        text.inputMode = 'numeric';
        text.autocomplete = 'off';
        text.dir = 'ltr';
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

        text.addEventListener('input', () => {
            const p = parseParts(text.value);
            const digits = p ? p.all : '';
            // בזמן הקלדה: ספרות בלבד עד 8. רק כשמלאו 8 ספרות — מציגים DD/MM/YYYY.
            // כל הוספת מפריד מוקדם מדי מזיזה את הסמן ושוברת את ההקלדה.
            let shown = digits;
            if (digits.length === 8) {
                shown = `${digits.slice(0,2)}/${digits.slice(2,4)}/${digits.slice(4,8)}`;
            }
            text.value = shown;
            // הסמן תמיד בסוף — אחרת הדפדפן מכניס את התו הבא במקום הלא נכון
            text.setSelectionRange(shown.length, shown.length);
            pushToNative();
        });

        text.addEventListener('blur', () => {
            // נירמול סופי: 31122026 → 31/12/2026.
            // אם התאריך שלם וחוקי — מעצבים DD/MM/YYYY.
            // אם חלקי (למשל 7 ספרות) — מעצבים לפי הספרות שיש, בלי לאבד אותן.
            const p = parseParts(text.value);
            if (!p) { text.classList.remove('is-invalid'); return; }
            const iso = partsToIso(p);
            if (iso) {
                text.value = isoToDisplay(iso);
                text.classList.remove('is-invalid');
            } else {
                // קלט חלקי/לא חוקי — משאירים את הספרות, ומסמנים שהתאריך לא תקין,
                // כדי שלא תיראה כאילו הוזן תאריך תקין.
                text.value = p.all.length >= 5
                    ? `${p.all.slice(0,2)}/${p.all.slice(2,4)}/${p.all.slice(4)}`
                    : p.all;
                text.classList.add('is-invalid');
            }
        });

        // בורר התאריכים של הדפדפן — מעדכן את שדה הטקסט
        input.addEventListener('change', () => {
            if (input.value) text.value = isoToDisplay(input.value);
        });

        // ערך התחלתי (אם ה-HTML הגדיר value)
        if (input.value) text.value = isoToDisplay(input.value);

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
        input.__syncDisplay = () => { text.value = isoToDisplay(input.value); };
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