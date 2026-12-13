document.addEventListener('DOMContentLoaded', () => {

    const $ = s => document.querySelector(s);
    const $$ = s => document.querySelectorAll(s);

    let currentUser = Api.user();
    let page = 1;
    let totalPages = 1;
    const PAGE_SIZE = 5;

    const toast = (msg, type = '') => {
        const el = $('#toast');
        el.textContent = msg;
        el.className = 'toast show ' + type;
        clearTimeout(el._t);
        el._t = setTimeout(() => el.className = 'toast', 3600);
    };

    // תאריך לפי העדפת המשתמשת (לועזי / עברי / שתי הצורות). יום בשבוע
    // מוצג רק בלועזי — בעברי "כ״ה כסלו" הוא התצוגה המקובלת.
    const fmtDate = iso => window.KdamPrefs
        ? window.KdamPrefs.format(iso, { withWeekday: true })
        : new Date(iso).toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'long' });
    const fmtTime = iso => new Date(iso).toLocaleTimeString('he-IL',
        { hour: '2-digit', minute: '2-digit' });
    const fmtDateTime = iso => `${fmtDate(iso)} · ${fmtTime(iso)}`;

    const partLabel = p => ({ Morning: 'בוקר', Noon: 'צהריים', Afternoon: 'אחר הצהריים', Evening: 'ערב' }[p] || p);

    // ===== תזכורות חכמות =====
    // "מחר" / "בעוד 3 ימים" / "באיחור יומיים" — חישוב לפי תאריך בלבד (DueDate = DateOnly).
    // מחזיר null כשאין מה להתריע (משימה שהושלמה, או יותר משבוע מהיום).
    const dayDiff = (dueKey, todayK) => {
        const [dy, dm, dd] = String(dueKey).split('-').map(Number);
        const [ty, tm, td] = String(todayK).split('-').map(Number);
        const due = Date.UTC(dy, dm - 1, dd);
        const today = Date.UTC(ty, tm - 1, td);
        return Math.round((due - today) / 86400000);   // חיובי = עתיד, שלילי = איחור
    };
    const reminderInfo = (task) => {
        if (isCompleted(task.status) || task.status === 'Cancelled') return null;
        const d = dayDiff(dateOnlyKey(task.dueDate), todayKey());
        let tone, text;
        if (d < 0) {
            tone = 'overdue';
            text = d === -1 ? 'באיחור יום' : `באיחור ${Math.abs(d)} ימים`;
        } else if (d === 0) {
            tone = 'today';
            text = 'היום';
        } else if (d === 1) {
            tone = 'soon';
            text = 'מחר';
        } else if (d <= 7) {
            tone = 'soon';
            text = `בעוד ${d} ימים`;
        } else {
            return null;   // רחוק מדי מכדי להתריע
        }
        return { tone, text, days: d };
    };
    const reminderChip = (task) => {
        const r = reminderInfo(task);
        return r ? `<span class="due-chip ${r.tone}">${r.text}</span>` : '';
    };
    const statusLabel = s => ({
        Pending: 'ממתין', InProgress: 'בתהליך', Completed: 'הושלם', Cancelled: 'בוטל'
    }[s] || s);
    const statusClass = s => ({ Pending: '', InProgress: 'progress', Completed: 'done', Cancelled: 'cancelled' }[s] || '');
    const isCompleted = s => s === 'Completed';

    // "היום" לפי שעון ישראל — לא UTC. בצהריים UTC הזמן כבר יום אחר.
    const localDateKey = (y, m, d) =>
        `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const todayKey = () => {
        const n = new Date(Date.now() + new Date().getTimezoneOffset() * 60000);
        return localDateKey(n.getFullYear(), n.getMonth(), n.getDate());
    };

    // DateOnly מהשרת מגיע כ-"2026-12-09". new Date() על זה מפרש UTC וגורר הזזה של יום.
    const dateOnlyKey = iso => String(iso || '').slice(0, 10);

    // DateTimeUtc מהשרת → תאריך מקומי בישראל כ-"YYYY-MM-DD".
    // פגישה ב-22:30 UTC ב-6 בדצמבר היא 00:30 ב-7 בדצמבר בישראל — ולכן אסור
    // להשתמש ב-slice(0,10), שנותן את תאריך ה-UTC. ממירים דרך Asia/Jerusalem.
    const localDateFromUtc = iso => {
        if (!iso) return '';
        try {
            const parts = new Intl.DateTimeFormat('en-CA', {
                timeZone: 'Asia/Jerusalem',
                year: 'numeric', month: '2-digit', day: '2-digit'
            }).formatToParts(new Date(iso));
            const g = t => parts.find(p => p.type === t)?.value;
            return `${g('year')}-${g('month')}-${g('day')}`;
        } catch {
            return String(iso).slice(0, 10);
        }
    };

    const esc = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

    const showScreen = id => {
        $$('.screen').forEach(s => s.classList.remove('active'));
        $(`#${id}`).classList.add('active');
    };

    // ===== Auth =====
    // "הצג סיסמה" — לכל שדה סיסמה בכל אתר.
    $$('[data-pw-toggle]').forEach(btn => {
        btn.addEventListener('click', () => {
            const input = btn.parentElement.querySelector('input');
            if (!input) return;
            const show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            btn.classList.toggle('is-on', show);
            btn.setAttribute('aria-label', show ? 'הסתרת סיסמה' : 'הצגת סיסמה');
            btn.setAttribute('title', show ? 'הסתרת סיסמה' : 'הצגת סיסמה');
        });
    });

    $('#login-form').addEventListener('submit', async e => {
        e.preventDefault();
        const f = new FormData(e.target);
        // "הישארי מחוברת": אם מסומן — הטוקן נשמר ב-localStorage (ברירת מחדל).
        // אם לא — ב-sessionStorage ונמחק בסגירת הכרטיסייה/דפדפן.
        Api.useRemember(f.get('remember') === 'on');
        try {
            const res = await Api.post('/auth/login', { email: f.get('email'), password: f.get('password') });
            Api.saveAuth(res);
            currentUser = res;
            enterApp();
        } catch (err) { toast(err.message, 'error'); }
    });

    // תאריכי החתונה נדרשים רק לכלה — מוסתרים לבעלת מקצוע
    const syncBrideFields = () => {
        const isBride = $('#role-select').value === '1';
        $$('.bride-only').forEach(el => {
            el.style.display = isBride ? '' : 'none';
            // שדה התאריך המקורי (type=date) הוא זה שנשלח. השדה הנראה
            // (datefield-display) אינו נדרש — אחרת ולנטיציית הדפדפן הייתה
            // דורשת שיהיה בו טקסט, וחוסמת אישור של תאריך מהבורר.
            const input = el.querySelector('input[type="date"]');
            if (input) input.required = isBride;
        });
    };
    $('#role-select').addEventListener('change', syncBrideFields);
    syncBrideFields();

    $('#register-form').addEventListener('submit', async e => {
        e.preventDefault();
        const f = new FormData(e.target);
        const role = parseInt(f.get('role'), 10);
        const payload = {
            fullName: f.get('fullName'),
            email: f.get('email'),
            password: f.get('password'),
            role
        };
        // שדות DateOnly נשלחים כ-"YYYY-MM-DD" — בדיוק מה ש-System.Text.Json מצפה לו
        if (role === 1) {
            payload.engagementDate = f.get('engagementDate');
            payload.weddingDate = f.get('weddingDate');
        }

        try {
            const res = await Api.post('/auth/register', payload);
            Api.saveAuth(res);
            currentUser = res;
            // "ברוכה הבאה" רק לכלה; לבעלת מקצוע — ברכה ניטרלית.
            toast(res.role === 'Bride' ? 'ברוכה הבאה!' : 'החשבון נוצר בהצלחה', 'success');
            enterApp();
        } catch (err) { toast(err.message, 'error'); }
    });

    $('#logout-btn').addEventListener('click', () => { Api.clearAuth(); window.location.reload(); });

    // בורר סגנון התאריך. משנה את ההעדפה ומרענן את התצוגה הנוכחית —
    // בלי טעינת עמוד מחדש (הנתונים כבר בזיכרון).
    (() => {
        const sel = $('#date-format-select');
        if (!sel || !window.KdamPrefs) return;
        sel.value = window.KdamPrefs.get();
        // הבורר שייך לסרגל של האפליקציה — מוסתר כל עוד לא התחברו
        const syncVisibility = () => {
            sel.parentElement.style.display = currentUser && Api.token() ? '' : 'none';
        };
        syncVisibility();
        // enterApp נקרא אחרי התחברות — הפעם שבאמת צריך להציג
        window.__syncDateFormatVisibility = syncVisibility;
        sel.addEventListener('change', () => {
            window.KdamPrefs.set(sel.value);
            // מרעננים את התצוגה הפעילה — הטעינה מחדש מציירת מחדש
            // את כל התאריכים לפי ההעדפה החדשה.
            const active = $('.nav-btn.active');
            if (active) active.click();
            // שדות התאריך שבטופסי הדיאלוג — מתעדכנים מה-ISO שבתוכם
            $$('input[type="date"].datefield-native').forEach(i => {
                if (typeof i.__syncDisplay === 'function') i.__syncDisplay();
            });
        });
    })();

    $$('.tab').forEach(t => t.addEventListener('click', () => {
        $$('.tab').forEach(x => x.classList.remove('active'));
        $$('.form').forEach(x => x.classList.remove('active'));
        t.classList.add('active');
        $(`#${t.dataset.tab}-form`).classList.add('active');
    }));

    // ===== Navigation =====
    $$('.nav-btn').forEach(b => b.addEventListener('click', () => {
        $$('.nav-btn').forEach(x => x.classList.remove('active'));
        $$('.view').forEach(x => x.classList.remove('active'));
        b.classList.add('active');
        $(`#view-${b.dataset.view}`).classList.add('active');
        if (b.dataset.view === 'tasks') { loadHero(); loadTasks(); }
        if (b.dataset.view === 'book') loadTaskOptions();
        if (b.dataset.view === 'reminders') loadReminders();
        if (b.dataset.view === 'calendar') loadCalendar();
        if (b.dataset.view === 'archive') loadArchive();
        if (b.dataset.view === 'slots') loadSlots();
    }));

    // ===== Calendar =====
    let calCursor = new Date();          // החודש המוצג
    let calInitialized = false;          // רק בכניסה הראשונה קופצים לחודש של המשימה הבאה
    let calTasks = [];                   // כל המשימות של החודש (כולל שהושלמו)
    let calAppointments = [];            // הפגישות הקבועות של הכלה (כל הטווחים)

    const startOfMonth = d => new Date(d.getFullYear(), d.getMonth(), 1);
    const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);
    const lastDayOfMonth = d => new Date(d.getFullYear(), d.getMonth() + 1, 0);

    async function loadCalendar() {
        const grid = $('#calendar-grid');
        grid.innerHTML = '<p class="empty">טוען…</p>';
        $('#calendar-day-panel').innerHTML = '';

        // בכניסה הראשונה — דלג לחודש שבו יש עבודה. חודש נוכחי ריק נראה כמו באג.
        if (!calInitialized) {
            calInitialized = true;
            try {
                const upcoming = await Api.get('/tasks/calendar?statuses=Pending,InProgress');
                if (upcoming.length) {
                    const next = dateOnlyKey(upcoming[0].dueDate);
                    const [y, m] = next.split('-').map(Number);
                    const month = new Date(y, m - 1, 1);
                    const today = new Date();
                    // רק אם המשימה הבאה בחודש אחר — ולא אם היא כבר כאן
                    if (month.getFullYear() !== today.getFullYear() ||
                        month.getMonth() !== today.getMonth()) {
                        calCursor = month;
                    }
                }
            } catch { /* נופלים חזרה לחודש הנוכחי */ }
        }

        const first = startOfMonth(calCursor);
        const last = lastDayOfMonth(first);
        const from = localDateKey(first.getFullYear(), first.getMonth(), 1);
        const to = localDateKey(last.getFullYear(), last.getMonth(), last.getDate());

        $('#cal-title').textContent = first.toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });

        try {
            // statuses חסר → כל הסטטוסים, כולל שהושלמו. זה כל ההבדל בין
            // הרשימה הראשית (בלי ארכיון) לבין הלוח.
            calTasks = await Api.get(`/tasks/calendar?from=${from}&to=${to}`);
            // פגישות קבועות בחודש — מוצגות בלוח יחד עם המשימות.
            // כשל כאן אינו מפיל את הלוח: משימות עדיין מוצגות.
            calAppointments = await Api.get('/appointments').catch(() => []);
            renderCalendar(first, last);
        } catch (e) {
            grid.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
        }
    }

    function renderCalendar(first, last) {
        const grid = $('#calendar-grid');
        const byDay = {};
        calTasks.forEach(t => {
            const k = dateOnlyKey(t.dueDate);
            (byDay[k] ||= []).push(t);
        });

        // שבוע מתחיל בראשון (0). משבצות ריקות לפני היום הראשון.
        const lead = first.getDay();
        const daysInMonth = last.getDate();
        const today = todayKey();
        const cells = [];

        // כותרות ימים. הקונטיינר dir=rtl, ולכן העמודה הראשונה היא הימנית ביותר —
        // ראשון צריך להיות ראשון ברשימה כדי להופיע מימין.
        const dow = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
        cells.push(...dow.map(d => `<div class="cal-dow">${d}</div>`));

        for (let i = 0; i < lead; i++) cells.push('<div class="cal-cell cal-blank"></div>');

        for (let d = 1; d <= daysInMonth; d++) {
            const key = localDateKey(first.getFullYear(), first.getMonth(), d);
            const items = byDay[key] || [];
            const overdue = items.some(t => t.isOverdue);
            const done = items.length > 0 && items.every(t => isCompleted(t.status));

            // פגישות של אותו יום (לפי תאריך מקומי בישראל)
            const appts = calAppointments.filter(a => localDateFromUtc(a.startTimeUtc) === key);

            cells.push(`
                <button class="cal-cell ${key === today ? 'cal-today' : ''}
                        ${overdue ? 'cal-overdue' : ''} ${done ? 'cal-done' : ''}"
                        data-cal-day="${key}">
                    <span class="cal-num">${d}</span>
                    ${items.length || appts.length
                        ? `<span class="cal-count">${items.length + appts.length}</span>` : ''}
                    ${items.slice(0, 2).map(t =>
                        `<span class="cal-dot ${statusClass(t.status)} ${t.isOverdue ? 'overdue' : ''}"></span>`
                    ).join('')}
                    ${appts.slice(0, 2).map(() => `<span class="cal-dot appt"></span>`).join('')}
                </button>`);
        }

        grid.innerHTML = cells.join('');
        $$('[data-cal-day]').forEach(cell =>
            cell.addEventListener('click', () => showDay(cell.dataset.calDay, byDay[cell.dataset.calDay] || [])));
    }

    // "2026-12-09" ← "יום רביעי, 9 בדצמבר 2026"
    function prettyDay(key) {
        if (!key) return '';
        const [y, m, d] = String(key).split('-').map(Number);
        if (!y || !m || !d) return String(key);
        return new Date(y, m - 1, d).toLocaleDateString('he-IL', {
            weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
        });
    }

    // מיון לפי שעה: משימות עם PreferredHour עולות קודם לפי השעה (0–23),
    // ואחריהן משימות בלי שעה — מסודרות לפי חלק היום (בוקר → ערב).
    const PART_ORDER = { Morning: 1, Noon: 2, Afternoon: 3, Evening: 4 };
    function sortByHour(items) {
        return [...items].sort((a, b) => {
            const ha = Number.isInteger(a.preferredHour) ? a.preferredHour : null;
            const hb = Number.isInteger(b.preferredHour) ? b.preferredHour : null;
            if (ha !== null && hb !== null) return ha - hb;
            if (ha !== null) return -1;          // עם שעה לפני בלי שעה
            if (hb !== null) return 1;
            // שניהם בלי שעה — לפי חלק היום, ואז לפי מזהה (יציב)
            const pa = PART_ORDER[a.preferredPartOfDay] || 99;
            const pb = PART_ORDER[b.preferredPartOfDay] || 99;
            return pa !== pb ? pa - pb : a.id - b.id;
        });
    }

    // תווית הזמן של המשימה: שעה מדויקת אם יש, אחרת חלק היום.
    const timeLabel = t => Number.isInteger(t.preferredHour)
        ? `${String(t.preferredHour).padStart(2, '0')}:00`
        : partLabel(t.preferredPartOfDay);

    // ===== שעות תפוסות ומשימה בטופס =====
    // השרת הוא מקור האמת (GET /tasks/busy-hours). כאן רק שומרים את התשובה
    // של היום הנוכחי בטופס, כדי שהבדיקה תהיה מיידית ולא בקשה בכל הקלדה.
    let busyFor = { date: '', items: [] };

    async function loadBusyHours(dateKey) {
        if (!dateKey) { busyFor = { date: '', items: [] }; return busyFor; }
        if (busyFor.date === dateKey) return busyFor;
        busyFor = { date: dateKey, items: [], loading: true };
        try {
            const data = await Api.get(`/tasks/busy-hours?date=${encodeURIComponent(dateKey)}`);
            busyFor = { date: dateKey, items: Array.isArray(data) ? data : [] };
        } catch {
            // אין הרשאה/כשל — לא חוסמים את הטופס, השרת יבדוק שוב בשמירה
            busyFor = { date: dateKey, items: [] };
        }
        return busyFor;
    }

    // השעות שהמשימה תופסת: מהשעה שנבחרה, כמשך המשימה.
    function hoursOf(startHour, estimatedHours) {
        const count = Math.max(1, Math.min(Number(estimatedHours) || 1, 12));
        return Array.from({ length: count }, (_, i) => startHour + i);
    }
    const hh = h => `${String(h).padStart(2, '0')}:00`;
    const isFreeHour = h => !busyFor.items.some(b => b.hour === h);

    const clashOf = (startHour, estimatedHours) =>
        hoursOf(startHour, estimatedHours)
            .map(h => ({ hour: h, busy: busyFor.items.find(b => b.hour === h) }))
            .find(x => x.busy);

    // שעת ההתחלה של המשימה בטופס — מספר 0–23 או null.
    function formHour(form) {
        const raw = form.querySelector('input[name=preferredHour]')?.value;
        if (!raw) return null;
        const h = parseInt(String(raw).split(':')[0], 10);
        return Number.isInteger(h) ? h : null;
    }

    function formHours(form) {
        return parseInt(form.querySelector('input[name=estimatedHours]')?.value, 10) || 1;
    }

    // מצייר את אזור ההודעה מתחת לשדה השעה: התנגשות, או שעות פנויות.
    // הצעות הן *יחסיות* למשך המשימה — לא מציעים שעה שהמשך שלה נתקל באחרת.
    function renderHourHint(form, conflict) {
        const box = document.getElementById('task-hour-hint');
        if (!box) return;

        const dateVal = dateOnlyKey(form.querySelector('input[name=dueDate]')?.value);
        const hour = formHour(form);
        if (!dateVal) { box.className = 'task-hour-hint'; box.textContent = ''; return; }

        if (conflict) {
            const what = conflict.busy.kind === 'appointment' ? 'פגישה' : 'משימה';
            const free = [];
            for (let h = 7; h <= 21 && free.length < 4; h++) {
                if (!clashOf(h, formHours(form))) free.push(h);
            }

            box.className = 'task-hour-hint is-conflict';
            box.innerHTML = `
                <span class="hint-warn">⚠</span>
                כבר יש ${what} ב־${hh(conflict.hour)} ביום זה (${esc(conflict.busy.label)}).
                ${free.length ? 'פנוי:' : 'אין שעה פנויה באותו יום.'}
                ${free.map(h => `<button type="button" class="free-hour" data-free-hour="${h}">${hh(h)}</button>`).join(' ')}`;

            box.querySelectorAll('[data-free-hour]').forEach(btn => {
                btn.onclick = () => {
                    form.querySelector('input[name=preferredHour]').value = hh(Number(btn.dataset.freeHour));
                    renderHourHint(form, clashOf(Number(btn.dataset.freeHour), formHours(form)));
                    form.querySelector('input[name=preferredHour]').focus();
                };
            });
            return;
        }

        // אין התנגשות בשעה שנבחרה — רק מעירים על המשך שמתנגש.
        const span = hour === null ? [] : hoursOf(hour, formHours(form));
        const spill = span
            .map(h => ({ hour: h, busy: busyFor.items.find(b => b.hour === h) }))
            .find(x => x.busy);
        if (spill) {
            box.className = 'task-hour-hint is-conflict';
            box.textContent =
                `המשימה נמשכת ל־${hh(spill.hour)}, וכבר יש שם ${spill.busy.kind === 'appointment' ? 'פגישה' : 'משימה'}` +
                ` (${spill.busy.label}). אפשר לקצר את המשך או לבחור שעה מוקדמת יותר.`;
            return;
        }

        box.className = 'task-hour-hint';
        box.textContent = '';
    }

    // בודק את הטופס ומחזיר את ההתנגשות הראשונה (או null).
    // נקרא לפני שליחה — כדי שלא יהיה ניסיון שמירה כשל.
    function checkFormClash(form) {
        const dateVal = dateOnlyKey(form.querySelector('input[name=dueDate]')?.value);
        const hour = formHour(form);
        if (!dateVal || hour === null) return null;
        return clashOf(hour, formHours(form)) || null;
    }


    function attachAddToDay() {
        $$('[data-add-to-day]').forEach(btn => {
            btn.onclick = () => openTaskForDay(btn.dataset.addToDay);
        });
    }

    // פותח את טופס המשימה כשהתאריך כבר ממולא, ומציע שעה פנויה באותו יום.
    // השאילתה היא GET /availability/day — מחזירה את כל הסלוטים של היום
    // (פנוי/תפוס/חסום), ומכאן נגזרת "השעה הפנויה הבאה".
    async function openTaskForDay(dayKey) {
        const dlg = $('#task-dialog');
        const form = $('#task-form');
        form.reset();

        // 1. תאריך — הערך המקורי (hidden date input) + שדה התצוגה
        const dateInput = form.querySelector('input[name=dueDate]');
        if (dateInput) {
            dateInput.value = dayKey;                       // "YYYY-MM-DD"
            if (dateInput.__syncDisplay) dateInput.__syncDisplay();
        }

        const hourHint = $('#task-hour-hint');
        if (hourHint) { hourHint.textContent = ''; hourHint.className = 'task-hour-hint'; }

        dlg.showModal();

        // 2. השעות התפוסות ביום — קודם כל, כי הן קובעות מה מוצע.
        busyFor = { date: '', items: [] };
        await loadBusyHours(dayKey);

        // 3. שעה מוצעת — השעה הפנויה הראשונה, שהמשך שלה גם הוא פנוי.
        const hourInput = form.querySelector('input[name=preferredHour]');
        if (hourInput && !hourInput.value) {
            for (let h = 8; h <= 20; h++) {
                if (!clashOf(h, 2)) {                       // ברירת מחדל: משימה של שעתיים
                    hourInput.value = hh(h);
                    form.querySelector('select[name=preferredPartOfDay]').value = String(hourToPart(h));
                    break;
                }
            }
        }

        // 4. הצעות של בעלות מקצוע — מידע בלבד, לא חוסם.
        try {
            const day = await Api.get(`/availability/day?date=${dayKey}`);
            const slots = day?.slots || [];
            if (hourHint && slots.length && !formHour(form)) {
                const freeN = slots.filter(s => s.status === 'Available').length;
                const busyN = slots.filter(s => s.status !== 'Available').length;
                hourHint.textContent = `${freeN} חלונות פנויים · ${busyN} תפוסים ביום זה`;
            }
        } catch {
            // אין הרשאה או כשל — הטופס עדיין עובד, פשוט בלי הצעה
        }
    }

    // 05–11 בוקר, 11–14 צהריים, 14–18 אחר הצהריים, אחרת ערב.
    function hourToPart(h) {
        if (h < 11) return 1;
        if (h < 14) return 2;
        if (h < 18) return 3;
        return 4;
    }

    function showDay(key, items) {
        const panel = $('#calendar-day-panel');
        const appts = calAppointments.filter(a => localDateFromUtc(a.startTimeUtc) === key);

        if (!items.length && !appts.length) {
            panel.innerHTML = `
                <div class="day-panel-head">
                    <h3>${esc(prettyDay(key))}</h3>
                    <div class="day-panel-tools">
                        <button type="button" class="btn-ghost btn-add-to-day" data-add-to-day="${key}">
                            ＋ הוספה ליום הזה
                        </button>
                    </div>
                </div>
                <p class="empty">אין משימות ואין פגישות ביום זה.</p>`;
            attachAddToDay();
            return;
        }

        const sorted = sortByHour(items);
        const withHour = sorted.filter(t => Number.isInteger(t.preferredHour)).length;

        // פגישות ממוינות לפי שעת התחלה, ומוצגות *לפני* המשימות (זו שעה קשיחה).
        const apptRows = appts
            .sort((a, b) => new Date(a.startTimeUtc) - new Date(b.startTimeUtc))
            .map(a => `
                <div class="task-card day-item appt-item">
                    <div class="day-time exact">${esc(fmtTime(a.startTimeUtc))}</div>
                    <div class="task-info">
                        <h4>פגישה · ${esc(a.vendorName)}</h4>
                        <div class="task-meta">
                            <span>${esc(fmtTime(a.startTimeUtc))}–${esc(fmtTime(a.endTimeUtc))}</span>
                            <span class="appt-tag">פגישה קבועה</span>
                        </div>
                    </div>
                    <div class="task-side">
                        <span class="badge progress">מאושרת</span>
                    </div>
                </div>`).join('');

        const counts = [];
        if (appts.length) counts.push(appts.length === 1 ? 'פגישה אחת' : `${appts.length} פגישות`);
        if (items.length) counts.push(items.length === 1 ? 'משימה אחת' : `${items.length} משימות`);

        panel.innerHTML = `
            <div class="day-panel-head">
                <h3>${esc(prettyDay(key))}</h3>
                <div class="day-panel-tools">
                    <span class="day-panel-sub">${counts.join(' · ')}${withHour ? ` · מסודר לפי שעה` : ''}</span>
                    <button type="button" class="btn-ghost btn-add-to-day" data-add-to-day="${key}">
                        ＋ הוספה ליום הזה
                    </button>
                </div>
            </div>
            <div class="day-list">
            ${apptRows}
            ${sorted.map(t => `
                <div class="task-card day-item ${isCompleted(t.status) ? 'done' : ''} ${t.isOverdue ? 'overdue' : ''}">
                    <div class="day-time ${Number.isInteger(t.preferredHour) ? 'exact' : ''}">${esc(timeLabel(t))}</div>
                    <div class="task-info">
                        <h4>${esc(t.title)}</h4>
                        <div class="task-meta">
                            <span>${t.estimatedHours} שעות</span>
                            ${reminderChip(t)}
                        </div>
                    </div>
                    <div class="task-side">
                        <span class="badge ${statusClass(t.status)}">${statusLabel(t.status)}</span>
                        ${!isCompleted(t.status)
                            ? `<button class="btn-ghost" data-cal-done="${t.id}">השלמה</button>` : ''}
                    </div>
                </div>`).join('')}
            </div>`;

        attachAddToDay();

        $$('[data-cal-done]').forEach(btn => btn.addEventListener('click', async () => {
            const ok = await window.confirmAction({
                title: 'סימון משימה כהושלמה',
                message: 'המשימה תעבור לארכיון. תוכלי למצוא אותה שם תמיד.',
                confirmLabel: 'השלמה',
                danger: false
            });
            if (!ok) return;
            btn.disabled = true;
            try {
                await Api.patch(`/tasks/${btn.dataset.calDone}/status`, { status: 3 });
                toast('המשימה הושלמה והועברה לארכיון', 'success');
                loadCalendar();
            } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
        }));
    }

    $('#cal-prev').addEventListener('click', () => { calCursor = addMonths(calCursor, -1); loadCalendar(); });
    $('#cal-next').addEventListener('click', () => { calCursor = addMonths(calCursor, 1); loadCalendar(); });

    // ===== Archive =====
    async function loadArchive() {
        const box = $('#archive-list');
        box.innerHTML = '<p class="empty">טוען…</p>';
        try {
            const items = await Api.get('/tasks/calendar?statuses=Completed');
            if (!items.length) {
                box.innerHTML = '<p class="empty">הארכיון ריק. משימה שתסומן כ"הושלמה" תופיע כאן.</p>';
                return;
            }
            // ה-API מחזיר בסדר עולה לפי DueDate — האחרונות (החדשות) קודם בארכיון
            box.innerHTML = items
                .slice()
                .reverse()
                .map(t => `
                <div class="task-card done">
                    <div class="task-info">
                        <h3>${esc(t.title)}</h3>
                        <div class="task-meta">
                            <span>${fmtDate(t.dueDate)}</span>
                            <span>${t.estimatedHours} שעות</span>
                        </div>
                    </div>
                    <div class="task-side">
                        <span class="badge done">הושלם</span>
                    </div>
                </div>`).join('');
        } catch (e) {
            box.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
        }
    }

    // ===== לוח מחוונים — "הדרך אל החופה" =====
    async function loadHero() {
        const hero = $('#wedding-hero');
        if (!hero) return;
        try {
            // תמיד שולפים מחדש — התאריך בכותרת מוצג לפי העדפה שיכולה
            // להשתנות (עברי / לועזי / שתי הצורות), ולכן אסור לשמור תצוגה.
            const w = await Api.get('/weddings/mine');
            if (!w) { hero.hidden = true; return; }

            heroLoaded = true;
            hero.hidden = false;
            const days = w.daysUntilWedding;
            $('#hero-days').textContent = days > 0 ? days : 0;

            $('#hero-date').textContent = window.KdamPrefs
                ? window.KdamPrefs.format(w.weddingDate, { long: true })
                : new Date(w.weddingDate).toLocaleDateString('he-IL',
                    { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

            const pct = Math.max(0, Math.min(100, Math.round(w.progressPercent)));
            $('#hero-percent').textContent = pct + '%';
            $('#hero-passed').textContent = `עברו ${w.daysPassed} מתוך ${w.totalDays} ימים`;
            $('#hero-total').textContent = w.totalDays;
            $('#hero-left').textContent = Math.max(0, days);

            // אנימציה: קובעים רוחב אחרי פריים, כדי שהמעבר ייראה
            const fill = $('#hero-bar-fill');
            fill.style.width = '0%';
            requestAnimationFrame(() => { fill.style.width = pct + '%'; });
        } catch {
            // אין חתונה (למשל בעלת מקצוע) — מסתירים בשקט
            hero.hidden = true;
        }
    }

    // ===== Tasks =====
    async function loadTasks() {
        const box = $('#task-list');
        box.innerHTML = '<p class="empty">טוען…</p>';
        try {
            const data = await Api.get(`/tasks?page=${page}&pageSize=${PAGE_SIZE}`);
            totalPages = data.totalPages || 1;

            if (!data.items.length) {
                box.innerHTML = '<p class="empty">אין משימות עדיין. לחצי על "משימה חדשה".</p>';
                updatePager(); return;
            }

            box.innerHTML = data.items.map(t => `
                <div class="task-card ${isCompleted(t.status) ? 'done' : ''}">
                    <div class="task-info">
                        <h3>${esc(t.title)}</h3>
                        <div class="task-meta">
                            <span>${fmtDate(t.dueDate)}</span>
                            <span>${t.estimatedHours} שעות</span>
<span>${t.preferredHour !== null && t.preferredHour !== undefined
    ? `${String(t.preferredHour).padStart(2, '0')}:00`
    : partLabel(t.preferredPartOfDay)}</span>
                            ${reminderChip(t)}
                        </div>
                    </div>
                    <div class="task-side">
                        <span class="badge ${statusClass(t.status)}">${statusLabel(t.status)}</span>
                        ${!isCompleted(t.status)
                            ? `<button class="btn-ghost" data-done="${t.id}">השלמה</button>` : ''}
                    </div>
                </div>`).join('');

            $$('[data-done]').forEach(btn => btn.addEventListener('click', async () => {
                const ok = await window.confirmAction({
                    title: 'סימון משימה כהושלמה',
                    message: 'המשימה תעבור לארכיון. תוכלי למצוא אותה שם תמיד.',
                    confirmLabel: 'השלמה',
                    danger: false
                });
                if (!ok) return;
                btn.disabled = true;
                try {
                    // גוף הבקשה הוא DTO: { status: 3 } — לא מספר גולמי
                    await Api.patch(`/tasks/${btn.dataset.done}/status`, { status: 3 });
                    toast('המשימה הושלמה והועברה לארכיון', 'success');
                    loadTasks();
                } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
            }));

            updatePager();
        } catch (e) { box.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
    }

    function updatePager() {
        $('#page-info').textContent = `עמוד ${page} מתוך ${totalPages}`;
        $('#prev-page').disabled = page <= 1;
        $('#next-page').disabled = page >= totalPages;
    }

    $('#prev-page').addEventListener('click', () => { if (page > 1) { page--; loadTasks(); } });
    $('#next-page').addEventListener('click', () => { if (page < totalPages) { page++; loadTasks(); } });

    // ===== New task =====
    $('#add-task-btn').addEventListener('click', async () => {
        const form = $('#task-form');
        form.reset();
        form.querySelector('#task-hour-hint').className = 'task-hour-hint';
        form.querySelector('#task-hour-hint').textContent = '';
        // התאריך ריק בפתיחה — משתמשים ב"היום" כברירת מחדל, כדי שהצעות
        // השעות הפנויות יופיעו מיד ולא אחרי בחירת תאריך.
        const dateInput = form.querySelector('input[name=dueDate]');
        if (dateInput && !dateInput.value) {
            const t = todayKey();
            dateInput.value = t;
            if (dateInput.__syncDisplay) dateInput.__syncDisplay();
        }
        $('#task-dialog').showModal();
        busyFor = { date: '', items: [] };
        await loadBusyHours(dateOnlyKey(dateInput?.value));
    });

    // --- בדיקת התנגשות חיה בתוך טופס המשימה ---
    // כל שינוי בתאריך, בשעה או במשך — בודקים מחדש. התאריך המשתנה טוען
    // מחדש את השעות התפוסות של אותו יום.
    (function wireTaskFormClash() {
        const form = $('#task-form');
        const hourField = form.querySelector('input[name=preferredHour]');
        const hoursField = form.querySelector('input[name=estimatedHours]');
        const dateField = form.querySelector('input[name=dueDate]');
        if (!form || !hourField) return;

        let timer = null;
        const recheck = async (loadDate = false) => {
            if (loadDate) {
                const k = dateOnlyKey(dateField.value);
                if (k !== busyFor.date) {
                    busyFor = { date: '', items: [] };
                    await loadBusyHours(k);
                }
            }
            renderHourHint(form, checkFormClash(form));
        };

        const schedule = (loadDate) => {
            clearTimeout(timer);
            timer = setTimeout(() => recheck(loadDate), 120);
        };

        hourField.addEventListener('input', () => schedule(false));
        hourField.addEventListener('change', () => schedule(false));
        hoursField.addEventListener('input', () => schedule(false));
        dateField.addEventListener('input', () => schedule(true));
        dateField.addEventListener('change', () => schedule(true));

        // חלק היום נגזר מהשעה — לא משאירים סתירה בין השניים.
        hourField.addEventListener('change', () => {
            const h = formHour(form);
            const sel = form.querySelector('select[name=preferredPartOfDay]');
            if (h !== null && sel) sel.value = String(hourToPart(h));
        });
    })();

    // כפתור "ביטול" בכל דיאלוג סוגר את הדיאלוג שהוא עצמו שייך אליו.
    // בעבר כולם סגרו את #task-dialog — ולכן בדיאלוגים האחרים הכפתור לא עשה דבר.
    $$('[data-close]').forEach(b => b.addEventListener('click', () => {
        const dialog = b.closest('dialog');
        if (dialog) dialog.close();
    }));

    $('#task-form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = new FormData(e.target);

    // בדיקה מול השעות התפוסות — לפני שליחה. אם השעה תפוסה, לא שולחים
    // בכלל: מציגים את השעה ואומרים מה פנוי. השרת בודק שוב בכל מקרה.
    const form = e.target;
    const wantedDate = dateOnlyKey(f.get('dueDate'));
    if (wantedDate !== busyFor.date) await loadBusyHours(wantedDate);
    const clash = checkFormClash(form);
    if (clash) {
        renderHourHint(form, clash);
        form.querySelector('input[name=preferredHour]')?.focus();
        const what = clash.busy.kind === 'appointment' ? 'פגישה' : 'משימה';
        toast(`ב־${hh(clash.hour)} כבר יש ${what} ביום זה`, 'error');
        return;
    }

    try {
        await Api.post('/tasks', {
            title: f.get('title'),
            estimatedHours: parseInt(f.get('estimatedHours'), 10),
            dueDate: f.get('dueDate'),
            preferredPartOfDay: parseInt(f.get('preferredPartOfDay'), 10),
            preferredHour: f.get('preferredHour')
                ? parseInt(f.get('preferredHour').split(':')[0], 10)
                : null
        });
        $('#task-dialog').close();
        e.target.reset();
        busyFor = { date: '', items: [] };      // המשימה החדשה תופסת שעה עכשיו
        page = 1;
        toast('המשימה נוספה', 'success');
        loadTasks();
    } catch (err) {
        // 409 מהשרת = השעה נתפסה בינתיים (לשונית אחרת/מכשיר אחר).
        if (err.status === 409) {
            busyFor = { date: '', items: [] };
            await loadBusyHours(wantedDate);
            renderHourHint(form, checkFormClash(form));
        }
        toast(err.message, 'error');
    }
});
// ===== Reminders =====
    // דף הבית = המשימות שלי. החתונה מוצגת פעם אחת ורק למי שיש לה חתונה רשומה.
    let heroLoaded = false;

    async function loadReminders() {
        const box = $('#reminders-list');
        box.innerHTML = '<p class="empty">טוען…</p>';
        try {
            const data = await Api.get('/reminders/upcoming');
            if (!data || !data.length) {
                box.innerHTML = '<p class="empty">אין תזכורות קרובות.</p>';
                return;
            }
            box.innerHTML = data.map(r => `
                <div class="task-card reminder-card">
                    <span class="reminder-icon" aria-hidden="true">🔔</span>
                    <div class="task-info">
                        <h3>${esc(r.message)}</h3>
                        <div class="task-meta">
                            <span>${fmtDateTime(r.remindAtUtc)}</span>
                            ${r.taskId ? '<span>מקושרת למשימה</span>' : ''}
                        </div>
                    </div>
                </div>`).join('');
        } catch (e) {
            box.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
        }
    }
    $('#add-reminder-btn').addEventListener('click', async () => {
        try {
            const data = await Api.get('/tasks?page=1&pageSize=50');
            const sel = $('#reminder-form select[name="taskId"]');
            sel.innerHTML = '<option value="">ללא</option>' +
                data.items.map(t => `<option value="${t.id}">${esc(t.title)}</option>`).join('');
        } catch { }

        $('#reminder-dialog').showModal();
    });

    $('#reminder-form').addEventListener('submit', async e => {
        e.preventDefault();
        const f = new FormData(e.target);
        const taskRaw = f.get('taskId');
        try {
            await Api.post('/reminders', {
                taskId: taskRaw ? parseInt(taskRaw, 10) : null,
                message: f.get('message'),
                remindAtUtc: f.get('remindAtUtc')
            });
            $('#reminder-dialog').close();
            e.target.reset();
            toast('התזכורת נוספה', 'success');
            loadReminders();
        } catch (err) { toast(err.message, 'error'); }
    });
    // ===== Slots (בעלת מקצוע / מנהל) =====
    const isoToLocalDate = iso => dateOnlyKey(iso);
    const isoToLocalTime = iso => {
        const d = new Date(iso);
        return d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
    };
    // תאריך+שעה "נאיביים" של ישראל (YYYY-MM-DD, HH:MM) → UTC ISO.
    //
    // למה לא new Date(y, m-1, d, hh, mm)? כי הוא מפרש את השעה באזור הזמן של
    // *המחשב*, לא של ישראל. מורה בחו"ל הייתה מקבלת שעה שגויה.
    //
    // למה לא חישוב קבוע של +2? כי ישראל עוברת ל-+3 בקיץ (סוף מרץ – סוף אוקטובר).
    // אנו משתמשים ב-Intl של הדפדפן עם timeZone: 'Asia/Jerusalem', שמכיר את
    // מעברי השעון הרשמיים (כולל תאריכים מדויקים של השנה).
    const israelLocalToUtc = (dateStr, timeStr) => {
        const [y, m, d] = dateStr.split('-').map(Number);
        const [hh, mm] = timeStr.split(':').map(Number);
        // 1. מוצאים את ה-UTC שמייצג את הרגע בו השעה בישראל היא hh:mm.
        //    טריק: בונים Date.UTC נאיבי, ואז שואלים את Intl איזו שעה ישראלית
        //    הייתה מתאימה לאותו רגע; ההפרש הוא ההיסט.
        const naiveUtc = Date.UTC(y, m - 1, d, hh, mm, 0);
        const parts = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Jerusalem',
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
            hour12: false
        }).formatToParts(new Date(naiveUtc));
        const get = type => Number(parts.find(p => p.type === type).value);
        const localMs = Date.UTC(get('year'), get('month') - 1, get('day'),
                                 get('hour') % 24, get('minute'), get('second'));
        // 2. ההיסט בפועל (במילישניות) בין רגע ה-UTC ש"הגענו אליו" לבין מה ש-Intl סיפר
        //    לנו עליו. ההפרש = כמה השעה המקומית מקדימה את ה-UTC (2 או 3 שעות).
        const offsetMs = localMs - naiveUtc;
        // 3. אם נתרגם את (שעה מקומית של ישראל) ל-UTC: מפחיתים את ההיסט.
        const trueUtcMs = naiveUtc - offsetMs;
        return new Date(trueUtcMs).toISOString();
    };

    let myVendorId = null;   // ה-Vendor שאליו נשייך סלוט חדש

    async function loadSlots() {
        const box = $('#slot-list');
        box.innerHTML = '<p class="empty">טוען…</p>';
        try {
            const slots = await Api.get('/slots');
            // לבעלת מקצוע עם כמה פרופילים השרת דורש vendorId מפורש.
            // לוקחים את הראשון שמופיע בסלוטים שלה (השרת כבר סינן לשלו בלבד).
            myVendorId = slots.length ? slots[0].vendorId : null;

            if (!slots.length) {
                box.innerHTML = '<p class="empty">אין סלוטים. לחצי "סלוט חדש" כדי לפתוח זמינות.</p>';
                return;
            }

            box.innerHTML = slots.map(s => {
                const booked = s.status === 'Booked';
                const blocked = s.status === 'Blocked';
                return `
                <div class="task-card ${booked ? 'slot-booked' : ''} ${blocked ? 'slot-blocked' : ''}" data-status="${s.status}">
                    <div class="task-info">
                        <h3>${fmtDate(s.startTimeUtc)}</h3>
                        <div class="task-meta">
                            <span>${isoToLocalTime(s.startTimeUtc)}–${isoToLocalTime(s.endTimeUtc)}</span>
                            <span>${s.durationHours} שעות</span>
                            ${booked && s.bookedByBrideName ? `<span class="slot-bride">👰 ${esc(s.bookedByBrideName)}</span>` : ''}
                        </div>
                    </div>
                    <div class="task-side">
                        <span class="badge ${s.status === 'Available' ? '' : s.status === 'Booked' ? 'progress' : 'cancelled'}">
                            ${s.status === 'Available' ? 'פנוי' : s.status === 'Booked' ? 'תפוס' : 'חסום'}
                        </span>
                        ${blocked ? `<button class="btn-ghost" data-unblock="${s.id}">שחרור</button>` : ''}
                        ${!booked ? `<button class="btn-ghost danger" data-del-slot="${s.id}">מחיקה</button>` : ''}
                    </div>
                </div>`;
            }).join('');

            $$('[data-del-slot]').forEach(btn => btn.addEventListener('click', async () => {
                const ok = await window.confirmAction({
                    title: 'מחיקת סלוט',
                    message: 'הסלוט יימחק לצמיתות. לא ניתן לשחזר אותו.',
                    confirmLabel: 'מחיקה'
                });
                if (!ok) return;
                btn.disabled = true;
                try {
                    await Api.delete(`/slots/${btn.dataset.delSlot}`);
                    toast('הסלוט נמחק', 'success');
                    loadSlots();
                } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
            }));

            $$('[data-unblock]').forEach(btn => btn.addEventListener('click', async () => {
                try {
                    await Api.post(`/slots/${btn.dataset.unblock}/unblock`, {});
                    toast('היום שוחרר', 'success');
                    loadSlots();
                } catch (e) { toast(e.message, 'error'); }
            }));
        } catch (e) {
            box.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
        }
    }

    $('#new-slot-btn').addEventListener('click', () => $('#slot-dialog').showModal());
    $('#block-day-btn').addEventListener('click', () => $('#block-dialog').showModal());

    $('#slot-form').addEventListener('submit', async e => {
        e.preventDefault();
        const f = new FormData(e.target);
        try {
            const payload = {
                startTimeUtc: israelLocalToUtc(f.get('date'), f.get('startTime')),
                endTimeUtc: israelLocalToUtc(f.get('date'), f.get('endTime'))
            };
            if (myVendorId) payload.vendorId = myVendorId;
            await Api.post('/slots', payload);
            $('#slot-dialog').close();
            e.target.reset();
            toast('הסלוט נוצר', 'success');
            loadSlots();
        } catch (err) { toast(err.message, 'error'); }
    });

    $('#block-form').addEventListener('submit', async e => {
        e.preventDefault();
        const f = new FormData(e.target);
        try {
            const blockPayload = { date: f.get('blockDate') };
            if (myVendorId) blockPayload.vendorId = myVendorId;
            await Api.post('/slots/block-day', blockPayload);
            $('#block-dialog').close();
            e.target.reset();
            toast('היום נחסם', 'success');
            loadSlots();
        } catch (err) { toast(err.message, 'error'); }
    });

    // ===== Booking =====
    async function loadTaskOptions() {
        const sel = $('#task-select');
        const btn = $('#search-slots-btn');
        try {
            const data = await Api.get('/tasks?page=1&pageSize=50');
            const items = data.items || [];
            if (!items.length) {
                sel.innerHTML = '<option value="">אין משימות עדיין</option>';
                sel.disabled = true;
                btn.disabled = true;
                return;
            }
            sel.disabled = false;
            btn.disabled = false;
            sel.innerHTML = items.map(t => `<option value="${t.id}">${esc(t.title)}</option>`).join('');
        } catch (e) {
            sel.innerHTML = '<option value="">טעינה נכשלה</option>';
            sel.disabled = true;
            btn.disabled = true;
            toast(e.message, 'error');
        }
    }

    $('#search-slots-btn').addEventListener('click', async () => {
        const taskId = $('#task-select').value;
        if (!taskId) return toast('בחרי משימה קודם', 'warn');

        const panel = $('#slots-panel');
        panel.innerHTML = '<p class="empty">מחפש…</p>';

        try {
            const slots = await Api.get(`/availability?taskId=${taskId}`);

            if (!slots.length) {
                panel.innerHTML = '<p class="empty">לא נמצאו חלונות פנויים מתאימים.</p>';
                return;
            }

            panel.innerHTML = slots.map(s => `
                <div class="slot-card">
                    <span class="vendor-avatar" aria-hidden="true">${esc((s.vendorName || '?').trim().charAt(0))}</span>
                    <div class="slot-info">
                        <strong>${esc(s.vendorName)}</strong>
                        <span class="slot-time">${fmtDate(s.startTimeUtc)} · ${fmtTime(s.startTimeUtc)}–${fmtTime(s.endTimeUtc)}</span>
                    </div>
                    <button class="btn-book" data-slot="${s.slotId}">קביעת פגישה</button>
                </div>`).join('');

            $$('[data-slot]').forEach(btn => btn.addEventListener('click', async () => {
                btn.disabled = true;
                btn.textContent = 'קובע…';
                try {
                    await Api.post('/appointments', {
                        slotId: parseInt(btn.dataset.slot, 10),
                        brideTaskId: parseInt(taskId, 10)
                    });
                    toast('הפגישה נקבעה!', 'success');
                    $('#search-slots-btn').click();
                } catch (err) {
                    if (err.status === 409) {
                        toast('הסלוט נתפס על ידי כלה אחרת — בחרי חלון אחר', 'warn');
                        $('#search-slots-btn').click();
                    } else {
                        toast(err.message, 'error');
                        btn.disabled = false;
                        btn.textContent = 'קביעת פגישה';
                    }
                }
            }));
        } catch (e) { panel.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
    });

    // ===== "היום שלי" — משימות ופגישות של היום והמחר =====
    // מקורות הנתונים:
    //   • משימות  → GET /tasks/calendar?from&to   (כלה בלבד — ראו authorize)
    //   • פגישות  → GET /availability?taskId=     (רק חלונות פנויים)
    //     לכן "פגישות" כאן נגזרות מהמשימות שיש להן פגישה קבועה.
    //     TODO: כשיהיה GET /appointments, נשתמש בו ישירות.
    const isoDay = (offset = 0) => {
        const d = new Date();
        d.setDate(d.getDate() + offset);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };

    function renderTodaySection(label, dateKey, items) {
        if (!items.length) {
            return `<div class="today-sec">
                <div class="today-sec-head"><h4>${label}</h4><span class="today-date">${esc(prettyDay(dateKey))}</span></div>
                <p class="empty today-empty">אין משימות</p>
            </div>`;
        }
        const sorted = sortByHour(items);
        return `<div class="today-sec">
            <div class="today-sec-head"><h4>${label}</h4><span class="today-date">${esc(prettyDay(dateKey))}</span></div>
            <div class="today-list">
                ${sorted.map(t => `
                    <div class="today-item ${isCompleted(t.status) ? 'done' : ''}">
                        <span class="day-time ${Number.isInteger(t.preferredHour) ? 'exact' : ''}">${esc(timeLabel(t))}</span>
                        <span class="today-item-title">${esc(t.title)}</span>
                        <span class="badge ${statusClass(t.status)}">${statusLabel(t.status)}</span>
                    </div>`).join('')}
            </div>
        </div>`;
    }

    async function openToday() {
        const dlg = $('#today-dialog');
        const body = $('#today-body');
        body.innerHTML = '<div class="today-skeleton"></div><div class="today-skeleton"></div>';
        dlg.showModal();

        const today = isoDay(0), tomorrow = isoDay(1);
        const now = new Date();
        $('#today-title').textContent = `היום שלי · ${now.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' })}`;

        try {
            // קריאה אחת לשני הימים — פחות בקשות
            const items = await Api.get(`/tasks/calendar?from=${today}&to=${tomorrow}`) || [];
            const open = items.filter(t => !isCompleted(t.status) && t.status !== 'Cancelled');
            const todayItems = open.filter(t => dateOnlyKey(t.dueDate) === today);
            const tomorrowItems = open.filter(t => dateOnlyKey(t.dueDate) === tomorrow);

            body.innerHTML =
                renderTodaySection('היום', today, todayItems) +
                renderTodaySection('מחר', tomorrow, tomorrowItems);
        } catch (e) {
            body.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
        }
    }

    $('#today-btn').addEventListener('click', openToday);
    $$('[data-today-close]').forEach(b => b.addEventListener('click', () => $('#today-dialog').close()));
    $('#today-goto-calendar').addEventListener('click', () => {
        $('#today-dialog').close();
        const btn = document.querySelector('.nav-btn[data-view="calendar"]');
        if (btn) btn.click();
    });

    // ===== חיפוש גלובלי =====
    // חיפוש בצד הלקוח על מה שכבר נטען: משימות, ספקים (אם זמינים), ופגישות.
    // לא פונה לשרת בכל הקלדה — יש כאן debounce. התוצאות לחיצות: מנווטות לתצוגה.
    const searchBox = $('#global-search');
    const searchResults = $('#search-results');
    let searchVendorCache = null;        // רשימת בעלות מקצוע — נטענת פעם אחת
    let searchIdx = -1;
    let searchTimer = null;

    function hideSearch() {
        searchResults.hidden = true;
        searchResults.innerHTML = '';
        searchIdx = -1;
    }

    async function runSearch(q) {
        if (!q || q.trim().length < 2) return hideSearch();
        const needle = q.trim().toLowerCase();

        const results = [];
        try {
            // משימות
            const tasks = await Api.get('/tasks?page=1&pageSize=100');
            (tasks.items || []).forEach(t => {
                if ((t.title || '').toLowerCase().includes(needle)) {
                    results.push({
                        kind: 'משימה',
                        title: t.title,
                        meta: `${fmtDate(t.dueDate)} · ${statusLabel(t.status)}`,
                        view: 'tasks'
                    });
                }
            });
        } catch { /* תפקיד שאינו כלה — אין משימות */ }

        // ספקים — נטענים פעם אחת ונשמרים. כל תפקיד רשאי לקרוא /vendors.
        try {
            if (!searchVendorCache) {
                const vd = await Api.get('/vendors?pageSize=100');
                searchVendorCache = vd.items || [];
            }
            searchVendorCache.forEach(v => {
                const hay = `${v.name || ''} ${v.categoryName || ''}`.toLowerCase();
                if (hay.includes(needle)) {
                    results.push({
                        kind: 'בעלת מקצוע',
                        title: v.name,
                        meta: v.categoryName || '',
                        view: 'book'
                    });
                }
            });
        } catch { /* אין הרשאה או רשימה ריקה — ממשיכים עם משימות בלבד */ }

        renderSearchResults(results.slice(0, 12), q.trim());
    }

    function renderSearchResults(results, q) {
        if (!results.length) {
            searchResults.innerHTML = `<div class="search-empty">לא נמצאו תוצאות ל־"${esc(q)}"</div>`;
            searchResults.hidden = false;
            return;
        }
        searchResults.innerHTML = results.map((r, i) => `
            <button type="button" class="search-row" data-search-idx="${i}" data-search-view="${esc(r.view)}">
                <span class="search-kind">${esc(r.kind)}</span>
                <span class="search-title">${esc(r.title)}</span>
                <span class="search-meta">${esc(r.meta)}</span>
            </button>`).join('');
        searchResults.hidden = false;
        searchIdx = -1;

        $$('.search-row').forEach(row => row.addEventListener('click', () => {
            const view = row.dataset.searchView;
            hideSearch();
            searchBox.value = '';
            const btn = document.querySelector(`.nav-btn[data-view="${view}"]`);
            if (btn) btn.click();
        }));
    }

    searchBox.addEventListener('input', () => {
        clearTimeout(searchTimer);
        const q = searchBox.value;
        searchTimer = setTimeout(() => runSearch(q), 220);
    });

    searchBox.addEventListener('keydown', (e) => {
        const rows = $$('.search-row');
        if (!rows.length) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); searchIdx = Math.min(searchIdx + 1, rows.length - 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); searchIdx = Math.max(searchIdx - 1, 0); }
        else if (e.key === 'Enter' && searchIdx >= 0) { e.preventDefault(); rows[searchIdx].click(); return; }
        else if (e.key === 'Escape') { hideSearch(); return; }
        rows.forEach((r, i) => r.classList.toggle('active', i === searchIdx));
    });

    document.addEventListener('click', (e) => {
        if (!e.target.closest('.topbar-search')) hideSearch();
    });

    // ===== Init =====
    function enterApp() {
        const chip = $('#user-name');
        chip.textContent = currentUser?.fullName || '';
        chip.hidden = !chip.textContent;
        if (typeof window.__syncDateFormatVisibility === 'function') window.__syncDateFormatVisibility();
        const role = currentUser?.role;

        // כלות רואות משימות/לוח/ארכיון/פגישות. בעלות מקצוע — סלוטים בלבד.
        // מנהל — ניהול בעלות מקצוע בלבד.
        const brideViews = ['tasks', 'calendar', 'archive', 'book', 'reminders'];
        const roleViews = {
            Vendor: ['slots'],
            Admin: ['admin']
        };
        $$('.nav-btn').forEach(b => {
            const v = b.dataset.view;
            const allowed = roleViews[role] ? roleViews[role].includes(v) : brideViews.includes(v);
            b.style.display = allowed ? '' : 'none';
        });

        // ברירת מחדל לפי תפקיד
        const first = role === 'Vendor' ? 'slots' : role === 'Admin' ? 'admin' : 'tasks';
        const btn = document.querySelector(`.nav-btn[data-view="${first}"]`);
        if (btn) btn.click();

        // הכפתור "משימה חדשה" לא רלוונטי לבעלת מקצוע
        $('#add-task-btn').style.display = role === 'Vendor' ? 'none' : '';

        // "היום שלי" מבוסס על משימות של כלה — לא רלוונטי לבעלת מקצוע ולמנהלת.
        // הסתרה עדיפה על הצגת שגיאת הרשאה.
        $('#today-btn').style.display = role === 'Bride' ? '' : 'none';

        showScreen('app-screen');
    }

    if (currentUser && Api.token()) enterApp();
    else showScreen('auth-screen');
});