'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PencilLine, Undo2, ShieldAlert, CheckCircle2, Loader2 } from 'lucide-react';
import FieldSourceLine from '@/components/FieldSourceLine';
import { EMPTY_VALUE, emptyOr } from '@/lib/uiText';

/**
 * The card's editing surface (Hassan, 2026-12-15).
 *
 * Every field the registry marks editable gets the same two actions: «تعديل
 * يدوي» and, while an edit is active, «إلغاء التعديل». A field with no value
 * says «لا توجد قيمة مسجلة». Under every value sits the one source line the
 * card prints: the real sheet name, or «السجل الأساسي للموظف» when the value
 * only exists in the employee's own record — never the word «الماستر».
 *
 * The national id is not an ordinary field: it opens its own path with the
 * seven controls, in Arabic, and its rollback.
 */

type FieldView = {
  field_name: string;
  label_ar: string;
  effective_value: string | null;
  source_sheet: string | null;
  is_manual: boolean;
  is_overridable: boolean;
};

const ERRORS: Record<string, string> = {
  confirmation_required: 'لازم تأكيد صريح قبل التغيير.',
  reason_required: 'اكتب سبب التعديل.',
  invalid_national_id: 'الرقم القومي لازم يكون 14 رقم بالظبط.',
  national_id_taken: 'الرقم القومي مسجل بالفعل لموظف تاني — التعديل لم يُحفظ.',
  same_national_id: 'الرقم الجديد هو نفسه الحالي.',
  value_required: 'اكتب القيمة الأول.',
  invalid_number: 'القيمة لازم تكون رقم.',
  invalid_date: 'القيمة لازم تكون تاريخ صحيح.',
  invalid_boolean: 'القيمة لازم تكون نعم أو لا.',
  field_not_overridable: 'لا تسمح هذه الخانة بالتعديل اليدوي.',
  scope_id_required: 'حدّد الاستمارة أو الحساب المرتبط بالتعديل.',
  no_active_override: 'لا يوجد تعديل يدوي سارٍ على هذه الخانة.',
  old_national_id_taken: 'الرقم القديم بقى مسجل لموظف تاني — التراجع متوقف.',
};

export default function FieldEditorPanel({ employeeId, displayedNationalId }: { employeeId: string; displayedNationalId?: string | null }) {
  const [fields, setFields] = useState<FieldView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ field: string; value: string; reason: string } | null>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [nidOpen, setNidOpen] = useState(false);
  const [nid, setNid] = useState({ value: '', reason: '', confirmed: false });
  const [nidInfo, setNidInfo] = useState<{ changeId?: string; oldId?: string; newId?: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/employee/${employeeId}/field-source`, { cache: 'no-store' });
      const j = await r.json();
      const map = (j?.fields ?? {}) as Record<string, FieldView>;
      setFields(Object.values(map).filter((f) => f && (f.is_overridable || f.is_manual || f.field_name === 'national_id')));
    } catch {
      setMsg({ tone: 'err', text: 'تعذّر قراءة الخانات.' });
    } finally {
      setLoading(false);
    }
  }, [employeeId]);

  useEffect(() => { void load(); }, [load]);

  const say = (tone: 'ok' | 'err', text: string) => { setMsg({ tone, text }); };

  const save = async (field: string, value: string, reason: string) => {
    setBusy(field);
    try {
      const r = await fetch(`/api/employee/${employeeId}/field-source`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ field, value, reason, confirmed_by: 'بطاقة الموظف' }),
      });
      const j = await r.json();
      if (!r.ok || !j?.success) say('err', ERRORS[String(j?.error ?? '')] || 'التعديل لم يُحفظ.');
      else { say('ok', 'اتحفظ التعديل، وهيفضل ثابت مع أي رفع.'); setEditing(null); await load(); }
    } catch { say('err', 'تعذّر الاتصال بالسيرفر.'); }
    finally { setBusy(null); }
  };

  const cancel = async (field: string) => {
    setBusy(field);
    try {
      const r = await fetch(`/api/employee/${employeeId}/field-source?field=${encodeURIComponent(field)}`, { method: 'DELETE' });
      const j = await r.json();
      if (!r.ok || !j?.success) say('err', ERRORS[String(j?.error ?? '')] || 'الإلغاء لم يتم.');
      else say('ok', j?.result?.restored_value ? `اتلغى التعديل، ورجعت القيمة المستوردة: ${j.result.restored_value}` : 'اتلغى التعديل.');
      await load();
    } catch { say('err', 'تعذّر الاتصال بالسيرفر.'); }
    finally { setBusy(null); }
  };

  const changeNid = async () => {
    setBusy('national_id');
    setNidInfo(null);
    try {
      const r = await fetch(`/api/employee/${employeeId}/national-id`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          new_national_id: nid.value,
          reason: nid.reason,
          confirmed: nid.confirmed,
          confirmed_by: 'بطاقة الموظف',
        }),
      });
      const j = await r.json();
      if (!r.ok || !j?.success) {
        const base = ERRORS[String(j?.error ?? '')] || 'التعديل لم يُحفظ.';
        say('err', j?.holder_name ? `${base} (${j.holder_name})` : base);
      } else {
        setNidInfo({ changeId: j.change_id, oldId: j.old_national_id, newId: j.new_national_id });
        say('ok', 'اتغيّر الرقم القومي، ونفس معرّف الموظف. الارتباطات اتفحصت ومسجلة.');
        setNid({ value: '', reason: '', confirmed: false });
        await load();
      }
    } catch { say('err', 'تعذّر الاتصال بالسيرفر.'); }
    finally { setBusy(null); }
  };

  const rollbackNid = async () => {
    if (!nidInfo?.changeId) return;
    setBusy('national_id');
    try {
      const r = await fetch(`/api/employee/${employeeId}/national-id`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ change_id: nidInfo.changeId, confirmed_by: 'بطاقة الموظف' }),
      });
      const j = await r.json();
      if (!r.ok || !j?.success) say('err', ERRORS[String(j?.error ?? '')] || 'التراجع لم يتم.');
      else { say('ok', 'اترجع الرقم القديم.'); setNidInfo(null); await load(); }
    } catch { say('err', 'تعذّر الاتصال بالسيرفر.'); }
    finally { setBusy(null); }
  };

  const rows = useMemo(() => fields, [fields]);

  if (loading) {
    return (
      <div className="glass-card" style={{ borderRadius: 18, padding: '1.25rem', marginBottom: 20, display: 'flex', gap: 8, alignItems: 'center' }}>
        <Loader2 style={{ width: 16, height: 16 }} className="spin" />
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink-3)' }}>جارٍ تحميل الخانات…</span>
      </div>
    );
  }

  return (
    <div className="glass-card" style={{ borderRadius: 18, padding: '1.25rem', marginBottom: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <PencilLine style={{ width: 18, height: 18, color: 'var(--primary)' }} />
        <h2 style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink-0)', margin: 0 }}>تعديل يدوي على خانات الكارت</h2>
      </div>
      <p style={{ fontSize: 12, color: 'var(--ink-4)', margin: '0 0 14px' }}>
        أي تعديل هنا يغلب قيمة الورقة ويبقى ثابتًا مع أي رفع حتى إلغائه.
      </p>

      {msg && (
        <div style={{ marginBottom: 12, fontSize: 12, fontWeight: 700, color: msg.tone === 'ok' ? 'var(--success)' : 'var(--danger)' }}>
          {msg.text}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 10 }}>
        {rows.filter((f) => f.field_name !== 'national_id').map((f) => {
          const value = String(f.effective_value ?? '').trim();
          const isEditing = editing?.field === f.field_name;
          return (
            <div key={f.field_name} style={{ padding: '10px 12px', borderRadius: 12, background: 'var(--ink-wash-2)', border: '1px solid var(--ink-wash-5)' }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-4)', marginBottom: 3 }}>{f.label_ar}</div>
              <div style={{ fontSize: 13, fontWeight: 800, color: value ? 'var(--ink-0)' : 'var(--ink-3)', wordBreak: 'break-word' }}>
                {emptyOr(value)}
              </div>
              <FieldSourceLine source={f} />
              {!isEditing ? (
                <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                  {f.is_overridable && (
                    <button type="button" onClick={() => setEditing({ field: f.field_name, value, reason: '' })}
                      style={{ fontSize: 11, fontWeight: 800, padding: '4px 10px', borderRadius: 8, border: '1px solid var(--ink-wash-6)', background: 'transparent', color: 'var(--primary)', cursor: 'pointer' }}>
                      تعديل يدوي
                    </button>
                  )}
                  {f.is_manual && (
                    <button type="button" onClick={() => cancel(f.field_name)} disabled={busy === f.field_name}
                      style={{ fontSize: 11, fontWeight: 800, padding: '4px 10px', borderRadius: 8, border: '1px solid var(--ink-wash-6)', background: 'transparent', color: 'var(--warn)', cursor: 'pointer' }}>
                      إلغاء التعديل
                    </button>
                  )}
                </div>
              ) : (
                <div style={{ marginTop: 8 }}>
                  <input value={editing.value} onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: 8, border: '1px solid var(--ink-wash-6)', fontSize: 12, marginBottom: 6 }} />
                  <input value={editing.reason} onChange={(e) => setEditing({ ...editing, reason: e.target.value })}
                    placeholder="سبب التعديل (اختياري)" style={{ width: '100%', padding: '6px 8px', borderRadius: 8, border: '1px solid var(--ink-wash-6)', fontSize: 12, marginBottom: 6 }} />
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" onClick={() => save(f.field_name, editing.value, editing.reason)} disabled={busy === f.field_name}
                      style={{ fontSize: 11, fontWeight: 800, padding: '4px 10px', borderRadius: 8, background: 'var(--primary)', color: '#fff', border: 0, cursor: 'pointer' }}>
                      حفظ
                    </button>
                    <button type="button" onClick={() => setEditing(null)}
                      style={{ fontSize: 11, fontWeight: 800, padding: '4px 10px', borderRadius: 8, border: '1px solid var(--ink-wash-6)', background: 'transparent', color: 'var(--ink-3)', cursor: 'pointer' }}>
                      إلغاء
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {/* The national id has its own path with the seven controls. */}
        <div style={{ padding: '10px 12px', borderRadius: 12, background: 'var(--ink-wash-2)', border: '1px solid rgba(245,158,11,0.35)' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-4)', marginBottom: 3, display: 'flex', alignItems: 'center', gap: 4 }}>
            <ShieldAlert style={{ width: 12, height: 12, color: 'var(--warn)' }} /> الرقم القومي
          </div>
          <div className="font-mono-pro" style={{ fontSize: 13, fontWeight: 800, color: 'var(--ink-0)' }}>
            {/* One number for this employee everywhere on the card: the id the
                resolver adopted, not the raw stored value (ChatGPT/Hassan, 2026-12-15). */}
            {String(displayedNationalId ?? rows.find((f) => f.field_name === 'national_id')?.effective_value ?? '').trim() || EMPTY_VALUE}
          </div>
          <FieldSourceLine source={rows.find((f) => f.field_name === 'national_id')} />
          {!nidOpen ? (
            <button type="button" onClick={() => setNidOpen(true)}
              style={{ marginTop: 8, fontSize: 11, fontWeight: 800, padding: '4px 10px', borderRadius: 8, border: '1px solid var(--ink-wash-6)', background: 'transparent', color: 'var(--primary)', cursor: 'pointer' }}>
              تعديل الرقم القومي
            </button>
          ) : (
            <div style={{ marginTop: 8 }}>
              <input value={nid.value} onChange={(e) => setNid({ ...nid, value: e.target.value })} placeholder="14 رقم"
                className="font-mono-pro" style={{ width: '100%', padding: '6px 8px', borderRadius: 8, border: '1px solid var(--ink-wash-6)', fontSize: 12, marginBottom: 6 }} />
              <input value={nid.reason} onChange={(e) => setNid({ ...nid, reason: e.target.value })} placeholder="سبب التعديل (مطلوب)"
                style={{ width: '100%', padding: '6px 8px', borderRadius: 8, border: '1px solid var(--ink-wash-6)', fontSize: 12, marginBottom: 6 }} />
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, color: 'var(--ink-3)', marginBottom: 6 }}>
                <input type="checkbox" checked={nid.confirmed} onChange={(e) => setNid({ ...nid, confirmed: e.target.checked })} />
                `أؤكد صحة الرقم الجديد وأن التغيير يتعلق بهوية الموظف.`</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" onClick={changeNid} disabled={busy === 'national_id'}
                  style={{ fontSize: 11, fontWeight: 800, padding: '4px 10px', borderRadius: 8, background: 'var(--warn)', color: '#fff', border: 0, cursor: 'pointer' }}>
                  حفظ الرقم
                </button>
                <button type="button" onClick={() => { setNidOpen(false); setNid({ value: '', reason: '', confirmed: false }); }}
                  style={{ fontSize: 11, fontWeight: 800, padding: '4px 10px', borderRadius: 8, border: '1px solid var(--ink-wash-6)', background: 'transparent', color: 'var(--ink-3)', cursor: 'pointer' }}>
                  إلغاء
                </button>
              </div>
              {nidInfo?.changeId && (
                <div style={{ marginTop: 8, fontSize: 11, fontWeight: 700, color: 'var(--ink-3)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--success)' }}>
                    <CheckCircle2 style={{ width: 12, height: 12 }} /> اتغير من {nidInfo.oldId} إلى {nidInfo.newId}
                  </div>
                  <button type="button" onClick={rollbackNid} disabled={busy === 'national_id'}
                    style={{ marginTop: 6, display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 800, padding: '4px 10px', borderRadius: 8, border: '1px solid var(--ink-wash-6)', background: 'transparent', color: 'var(--danger)', cursor: 'pointer' }}>
                    <Undo2 style={{ width: 12, height: 12 }} /> تراجع عن التغيير
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
