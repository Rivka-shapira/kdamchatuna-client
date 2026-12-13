/*
 * העדפות תצוגה — כרגע: פורמט התאריך בכל האתר.
 *
 * שלוש אפשרויות, נשמרות ב-localStorage:
 *   gregorian — '25/12/2026'             (ברירת מחדל)
 *   hebrew    — 'כ״ה כסלו תשפ״ז'
 *   both      — 'כ״ה כסלו תשפ״ז · 25/12/2026'
 *
 * כל רכיב שמציג תאריך קורא ל-KdamPrefs.format(iso) — וכך שינוי העדפה
 * אחת מחיל את עצמו בכל המסכים, בלי לגעת בכל מקום בנפרד.
 *
 * הקריאה והכתיבה מוגנות: אם ה-storage חסום (מצב פרטי, הרשאות), נשארים
 * בברירת המחדל בזיכרון בלבד — האתר לא נשבר.
 */
(function (global) {
    'use strict';

    const KEY = 'kdam.dateFormat';
    const MODES = ['gregorian', 'hebrew', 'both'];
    const LABELS = {
        gregorian: 'לועזי',
        hebrew: 'עברי',
        both: 'שתי הצורות',
    };

    let mode = readMode();

    function readMode() {
        try {
            const v = window.localStorage.getItem(KEY);
            return MODES.includes(v) ? v : 'gregorian';
        } catch {
            return 'gregorian';
        }
    }

    function writeMode(v) {
        try { window.localStorage.setItem(KEY, v); } catch { /* מצב מוגבל — בזיכרון בלבד */ }
    }

    // DD.MM.YYYY — מה שהמשתמשת קוראת
    function isoToDots(iso) {
        const [y, m, d] = String(iso || '').slice(0, 10).split('-');
        if (!y || !m || !d) return '';
        return `${d}.${m}.${y}`;
    }

    /**
     * 'YYYY-MM-DD' (או ISO עם שעה) → מחרוזת תצוגה לפי ההעדפה.
     * אופציות: { withWeekday, long } — לתצוגות שדורשות יום בשבוע / חודש בשמו.
     */
    function format(iso, opts) {
        if (!iso) return '';
        // ISO מלא ("2026-12-25T10:00:00Z") — לוקחים רק את התאריך
        const dateOnly = String(iso).slice(0, 10);
        const HD = window.HebrewDate;
        const o = opts || {};

        // יום בשבוע — בשתי הצורות ובארוך, לא בתצוגה העברית המצומצמת
        let weekday = '';
        if (o.withWeekday) {
            const [y, m, d] = dateOnly.split('-').map(Number);
            const dt = new Date(Date.UTC(y, m - 1, d));
            const wd = dt.toLocaleDateString('he-IL', { weekday: 'short', timeZone: 'UTC' });
            weekday = mode === 'hebrew' ? '' : wd + ' ';
        }

        const greg = o.withWeekday
            ? `${weekday}${isoToDots(dateOnly)}`
            : isoToDots(dateOnly);
        const heb = HD ? HD.format(dateOnly) : '';

        if (o.long) {
            // '25 בדצמבר 2026' — לתצוגות "תאריך ארוך"
            const [y, m, d] = dateOnly.split('-').map(Number);
            const longGreg = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('he-IL',
                { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
            if (mode === 'hebrew') return heb;
            if (mode === 'both') return heb ? `${heb} · ${longGreg}` : longGreg;
            return longGreg;
        }

        if (mode === 'hebrew') return heb || greg;
        if (mode === 'both') return heb ? `${heb} · ${greg}` : greg;
        return greg;
    }

    function get() { return mode; }

    function set(v) {
        if (!MODES.includes(v)) return;
        mode = v;
        writeMode(v);
        // מי שמאזין מחדש את עצמו — כך ניתן לרענן תצוגות בלי reload
        document.dispatchEvent(new CustomEvent('kdam:dateformat', { detail: { mode: v } }));
    }

    global.KdamPrefs = {
        MODES, LABELS, format, get, set,
        isoToDots,
    };
})(window);
