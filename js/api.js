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
 * שדות תאריך — תצוגה אחידה DD/MM/YYYY.
 *
 * הבעיה: <input type="date"> מציג את התאריך לפי שפת הדפדפן. בדפדפן באנגלית
 * זה MM/DD/YYYY (שגוי בעיניי ישראליות); בעברית זה DD/MM/YYYY. הערך שנשמר
 * תמיד נכון (ISO YYYY-MM-DD), אבל התצוגה מבלבלת.
 *
 * הפתרון: עוטפים כל input[type=date] בשכבת תצוגה: שדה טקסט לקריאה בלבד שמציג
 * DD/MM/YYYY, ובורר התאריכים המקורי נשאר מתחת (שקוף, על כל השכבה) — לחיצה
 * פותחת את הבורר המובנה. ה-input המקורי נשאר עם .value = ISO, ולכן *כל*
 * הקוד הקיים ממשיך לעבוד בלי שינוי.
 *
 * חשוב: ה-input המקורי נשאר בטופס, עם ה-name. FormData ממשיך לקרוא ממנו נכון.
 */
(function enhanceDateInputs() {
    function toDisplay(iso) {
        if (!iso) return '';
        const [y, m, d] = String(iso).split('-');
        if (!y || !m || !d) return '';
        return `${d}/${m}/${y}`;
    }

    function enhance(input) {
        if (input.dataset.dateEnhanced === '1') return;
        // datetime-local זהה בטיפול אך מחזיק גם שעה — לא נוגעים, רק date.
        if (input.type !== 'date') return;
        input.dataset.dateEnhanced = '1';

        const wrapper = document.createElement('div');
        wrapper.className = 'datefield';

        const display = document.createElement('input');
        display.type = 'text';
        display.className = 'datefield-display';
        display.readOnly = true;
        display.tabIndex = -1;
        display.placeholder = 'יום/חודש/שנה';
        display.setAttribute('aria-hidden', 'true');

        // מניחים את ה-input המקורי מתחת (שקוף) שתופס את הלחיצה ופותח בורר.
        input.classList.add('datefield-native');

        // סדר חשוב: קודם מכניסים את wrapper במקום input, ואז מעבירים את input לתוכו.
        // להפך — insertBefore(wrapper, input) היה נכשל כי input כבר ילד של wrapper.
        input.parentNode.insertBefore(wrapper, input);
        wrapper.appendChild(display);
        wrapper.appendChild(input);

        const sync = () => { display.value = toDisplay(input.value); };
        input.addEventListener('input', sync);
        input.addEventListener('change', sync);
        // כשהבורר נפתח/נסגר — ה-input מאותת.
        input.addEventListener('blur', sync);
        sync();

        // לחיצה על השכבה התצוגתית פותחת את הבורר (גיבוי ל-showPicker אם קיים).
        wrapper.addEventListener('click', (e) => {
            if (e.target === display || e.target === wrapper) {
                if (typeof input.showPicker === 'function') {
                    try { input.showPicker(); } catch { input.focus(); }
                } else { input.focus(); input.click(); }
            }
        });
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