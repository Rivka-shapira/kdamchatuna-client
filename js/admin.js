/*
 * מסך מנהל — ניהול בעלות מקצוע
 * ---------------------------
 * מודול עצמאי. אינו נוגע ב-app.js. תקשורת דרך Api הגלובלי (api.js),
 * שמזריק את ה-Bearer token ומטפל ב-401.
 *
 * חוזי ה-API המאומתים:
 *   GET  /vendors?pageSize=50                → { items: [{id,name,phone,address,categoryId,categoryName,tags}] }
 *   GET  /slots?vendorId={id}                → SlotDto[]
 *   POST /slots   { vendorId, startTimeUtc, endTimeUtc }       (Admin: vendorId חובה)
 *   POST /slots/block-day { vendorId, date }                   (date = "YYYY-MM-DD")
 *   POST /slots/{id}/unblock                 → 204
 *   DELETE /slots/{id}                       → 204
 *
 * עיתים: כמו app.js — DateOnly+HH:MM מקומי (ישראל) → UTC ISO.
 */
document.addEventListener('DOMContentLoaded', () => {

    const $ = s => document.querySelector(s);
    const $$ = s => document.querySelectorAll(s);

    // אין בדיקת תפקיד כאן! בדף טעינה המשתמש עדיין לא מחובר (Api.user() = null),
    // והבדיקה הייתה יוצאת לפני שהמשתמש התחבר בכלל. התפקיד נבדק בזמן המעבר למסך.
    const isAdmin = () => {
        const u = Api.user();
        return u && u.role === 'Admin';
    };

    const slotList = $('#admin-slot-list');
    const vendorSelect = $('#admin-vendor-select');
    const vendorInfo = $('#admin-vendor-info');
    const countEl = $('#admin-slots-count');
    const newSlotBtn = $('#admin-new-slot-btn');
    const blockBtn = $('#admin-block-day-btn');
    const slotDialog = $('#admin-slot-dialog');
    const blockDialog = $('#admin-block-dialog');

    let vendors = [];
    let currentVendorId = null;
    let slots = [];
    let filter = 'all';

    // ---- עזרים ----
    const esc = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

    const dateOnlyKey = iso => String(iso || '').slice(0, 10);
    const fmtDate = iso => {
        const d = new Date(iso);
        return d.toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'long' });
    };
    const fmtTime = iso => new Date(iso).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
    // זהה ל-app.js:Intl עם Asia/Jerusalem — מכבד שעון קיץ/חורף אמיתי.
    // לא new Date(...) — הוא תלוי באזור הזמן של המחשב, לא של ישראל.
    const israelLocalToUtc = (dateStr, timeStr) => {
        const [y, m, d] = dateStr.split('-').map(Number);
        const [hh, mm] = timeStr.split(':').map(Number);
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
        return new Date(naiveUtc - (localMs - naiveUtc)).toISOString();
    };

    const toast = (msg, type = '') => {
        const el = $('#toast');
        el.textContent = msg;
        el.className = 'toast show ' + type;
        clearTimeout(el._t);
        el._t = setTimeout(() => el.className = 'toast', 3600);
    };

    const statusLabel = s => ({ Available: 'פנוי', Booked: 'תפוס', Blocked: 'חסום' }[s] || s);
    const statusBadge = s => ({ Available: '', Booked: 'progress', Blocked: 'cancelled' }[s] || '');
    const todayKey = () => {
        const n = new Date();
        return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
    };

    // ---- טעינת ספקים ----
    async function loadVendors() {
        const data = await Api.get('/vendors?pageSize=50');
        vendors = data.items || [];
        if (!vendors.length) {
            vendorSelect.innerHTML = '<option value="">אין בעלות מקצוע במערכת</option>';
            return;
        }
        // מיון לפי קטגוריה ואז לפי שם
        vendors.sort((a, b) =>
            (a.categoryName || '').localeCompare(b.categoryName || '', 'he') ||
            (a.name || '').localeCompare(b.name || '', 'he'));

        vendorSelect.innerHTML = vendors
            .map(v => `<option value="${v.id}">${esc(v.name)} — ${esc(v.categoryName)}</option>`)
            .join('');
        currentVendorId = vendors[0].id;
        vendorSelect.value = currentVendorId;
        renderVendorInfo();
    }

    function renderVendorInfo() {
        const v = vendors.find(x => x.id === currentVendorId);
        if (!v) { vendorInfo.hidden = true; return; }
        vendorInfo.hidden = false;
        vendorInfo.innerHTML = `
            <strong>${esc(v.name)}</strong>
            <span>${esc(v.categoryName)}</span>
            ${v.phone ? `<span>טלפון: ${esc(v.phone)}</span>` : ''}
            ${(v.tags && v.tags.length)
                ? `<span>${v.tags.map(t => `<i class="vendor-tag">${esc(t)}</i>`).join('')}</span>`
                : ''}`;
    }

    // ---- טעינת סלוטים ----
    function renderSkeleton() {
        slotList.innerHTML = Array.from({ length: 4 }, () => '<div class="skeleton-row"></div>').join('');
    }

    function renderEmpty(msg, sub) {
        slotList.innerHTML = `
            <div class="admin-empty">
                <strong>${esc(msg)}</strong>
                ${sub ? `<span>${esc(sub)}</span>` : ''}
            </div>`;
    }

    async function loadSlots() {
        if (!currentVendorId) { renderEmpty('בחרי בעלת מקצוע'); return; }
        countEl.textContent = '';
        renderSkeleton();
        try {
            const res = await Api.get(`/slots?vendorId=${currentVendorId}`);
            slots = res || [];
            renderSlots();
        } catch (e) {
            slotList.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
        }
    }

    function renderSlots() {
        const visible = filter === 'all' ? slots : slots.filter(s => s.status === filter);
        countEl.textContent = `${visible.length} מתוך ${slots.length} סלוטים`;

        if (!slots.length) {
            renderEmpty('אין סלוטים לבעלת מקצוע זו', 'לחצי "סלוט חדש" כדי לפתוח זמינות');
            return;
        }
        if (!visible.length) {
            renderEmpty('אין סלוטים בסטטוס זה', 'שני סינון אחר');
            return;
        }

        slotList.innerHTML = visible.map(s => {
            const booked = s.status === 'Booked';
            const blocked = s.status === 'Blocked';
            return `
            <div class="slot-row" data-status="${esc(s.status)}" data-id="${s.id}">
                <div class="slot-main">
                    <div class="slot-date">${esc(fmtDate(s.startTimeUtc))}</div>
                    <div class="slot-time">${esc(fmtTime(s.startTimeUtc))}–${esc(fmtTime(s.endTimeUtc))} · ${s.durationHours} שעות</div>
                    ${booked && s.bookedByBrideName
                        ? `<div class="slot-bride-name">👰 ${esc(s.bookedByBrideName)}</div>` : ''}
                </div>
                <div class="slot-actions">
                    <span class="badge ${statusBadge(s.status)}">${statusLabel(s.status)}</span>
                    ${blocked ? `<button class="btn-ghost" data-unblock="${s.id}">שחרור</button>` : ''}
                    ${!booked ? `<button class="btn-ghost danger" data-del="${s.id}">מחיקה</button>` : ''}
                </div>
            </div>`;
        }).join('');

        $$('[data-del]').forEach(b => b.addEventListener('click', async () => {
            const ok = await window.confirmAction({
                title: 'מחיקת סלוט',
                message: 'הסלוט יימחק לצמיתות. לא ניתן לשחזר אותו.',
                confirmLabel: 'מחיקה'
            });
            if (!ok) return;
            b.disabled = true;
            try {
                await Api.delete(`/slots/${b.dataset.del}`);
                toast('הסלוט נמחק', 'success');
                await loadSlots();
            } catch (e) { toast(e.message, 'error'); b.disabled = false; }
        }));

        $$('[data-unblock]').forEach(b => b.addEventListener('click', async () => {
            b.disabled = true;
            try {
                await Api.post(`/slots/${b.dataset.unblock}/unblock`, {});
                toast('היום שוחרר', 'success');
                await loadSlots();
            } catch (e) { toast(e.message, 'error'); b.disabled = false; }
        }));
    }

    // ---- חיווט ----
    vendorSelect.addEventListener('change', () => {
        currentVendorId = parseInt(vendorSelect.value, 10) || null;
        renderVendorInfo();
        loadSlots();
    });

    $$('.filter-chip').forEach(chip => chip.addEventListener('click', () => {
        $$('.filter-chip').forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
        filter = chip.dataset.filter;
        renderSlots();
    }));

    newSlotBtn.addEventListener('click', () => {
        if (!currentVendorId) return toast('בחרי בעלת מקצוע קודם', 'warn');
        $('#admin-slot-form').reset();
        // ברירת מחדל: יום מחר. ה-input מוסתר (display:none) — מעדכנים את
        // שדה התצוגה דרך __syncDisplay כדי שהערך ייראה למשתמשת.
        const t = new Date(Date.now() + 86400000);
        const dateInput = $('#admin-slot-form input[name=date]');
        dateInput.value =
            `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
        if (dateInput.__syncDisplay) dateInput.__syncDisplay();
    });

    blockBtn.addEventListener('click', () => {
        if (!currentVendorId) return toast('בחרי בעלת מקצוע קודם', 'warn');
        $('#admin-block-form').reset();
        blockDialog.showModal();
    });

    $('#admin-slot-form').addEventListener('submit', async e => {
        e.preventDefault();
        const f = new FormData(e.target);
        const payload = {
            vendorId: currentVendorId,
            startTimeUtc: israelLocalToUtc(f.get('date'), f.get('startTime')),
            endTimeUtc: israelLocalToUtc(f.get('date'), f.get('endTime'))
        };
        const submitBtn = e.target.querySelector('button[type=submit]');
        submitBtn.disabled = true;
        try {
            await Api.post('/slots', payload);
            slotDialog.close();
            toast('הסלוט נוצר', 'success');
            await loadSlots();
        } catch (err) {
            if (err.status === 409) toast('הסלוט חופף לסלוט קיים — בחרי שעות אחרות', 'warn');
            else toast(err.message, 'error');
        } finally { submitBtn.disabled = false; }
    });

    $('#admin-block-form').addEventListener('submit', async e => {
        e.preventDefault();
        const f = new FormData(e.target);
        const submitBtn = e.target.querySelector('button[type=submit]');
        submitBtn.disabled = true;
        try {
            await Api.post('/slots/block-day', {
                vendorId: currentVendorId,
                date: f.get('blockDate')
            });
            blockDialog.close();
            toast('היום נחסם', 'success');
            await loadSlots();
        } catch (err) { toast(err.message, 'error'); }
        finally { submitBtn.disabled = false; }
    });

    // ---- אתחול בעת כניסה לתצוגה ----
    async function init() {
        if (!isAdmin()) return;
        try {
            await loadVendors();
            newSlotBtn.disabled = !vendors.length;
            blockBtn.disabled = !vendors.length;
            await loadSlots();
        } catch (e) {
            toast(e.message, 'error');
            renderEmpty('טעינת הנתונים נכשלה');
        }
    }

    // app.js מחבר מאזין לכל nav-btn. הסגנון שם הוא enterApp() שלוחץ על הכפתור,
    // אז אנחנו יכולים פשוט להקשיב ל-click שלנו. חשוב ששני המאזינים ירצו יחד.
    const navBtn = document.querySelector('.nav-btn[data-view="admin"]');
    if (navBtn) navBtn.addEventListener('click', () => { init(); });

    // fallback: אם הגשנו את הדף בתצוגה זו (רענון) — app.js לא לחוץ על הכפתור שלנו.
    const view = $('#view-admin');
    if (view && view.classList.contains('active')) init();

    // אירוע רענון חיצוני: ניתן לקרוא ל-window.dispatchEvent(new CustomEvent('kdam:admin:refresh')).
    window.addEventListener('kdam:admin:refresh', () => loadSlots());
});
