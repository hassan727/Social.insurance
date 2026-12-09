/**
 * بيانات أرقام وارد التأمين على كارت البحث: كارت لكل عامود، من غير أي جملة شرح
 * ومن غير أي قيمة فاضية (Hassan, 2026-12-09). الأعمدة اللي مالهاش قيمة بتتشال،
 * واللي ليها قيمة بتتعرض زي ما هي في الشيت.
 *
 * .warad-cards (app/globals.css): two per row on a phone, auto-fill on a wide
 * screen. Values wrap inside the card and nothing scrolls sideways.
 */
export type WaradCardItem = { label: string; value: string };

export default function WaradCards({ items }: { items: WaradCardItem[] }) {
  if (!items.length) return null;
  return (
    <div className="warad-group">
      <div className="warad-cards">
        {items.map((item, i) => (
          <div
            key={`${item.label}_${i}`}
            style={{
              background: 'var(--ink-wash-1)',
              border: '1px solid var(--ink-wash-4)',
              borderRadius: 12,
              padding: '8px 10px',
              minWidth: 0,
            }}
          >
            <div style={{ fontSize: 10, color: 'var(--ink-4)', marginBottom: 4, fontWeight: 700 }}>{item.label}</div>
            <div
              className="font-mono-pro"
              style={{
                fontSize: 12,
                fontWeight: 800,
                color: 'var(--ink-0)',
                lineHeight: 1.6,
                overflowWrap: 'anywhere',
                whiteSpace: 'normal',
              }}
            >
              {item.value}
            </div>
          </div>
          ))}
      </div>
    </div>
  );
}
