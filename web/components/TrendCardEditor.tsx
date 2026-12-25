'use client';
import { canAddParam, cardTitle, MAX_TITLE_LEN, moveCard, toggleParam, type TrendCardConfig } from '@/lib/trend-cards';
import { paramsByGroup } from '@/lib/trend-params';

const GROUPS = paramsByGroup();
const btn =
  'h-8 r-btn border border-line bg-panel px-2.5 text-xs font-semibold text-ink hover:bg-panel-2 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

/** Edit controls shown above one trend card: parameters, title, order, delete. */
export function CardEditor({ cards, index, onChange }: { cards: TrendCardConfig[]; index: number; onChange: (next: TrendCardConfig[]) => void }) {
  const card = cards[index];
  const patch = (p: Partial<TrendCardConfig>) => onChange(cards.map((c, k) => (k === index ? { ...c, ...p } : c)));
  return (
    <div className="flex flex-col gap-2 r-card border border-dashed border-accent bg-panel-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={card.title ?? ''}
          maxLength={MAX_TITLE_LEN}
          placeholder={cardTitle({ ...card, title: undefined })}
          aria-label="Judul kartu"
          onChange={(e) => patch({ title: e.target.value === '' ? undefined : e.target.value })}
          className="h-8 min-w-0 flex-1 r-btn border border-line bg-canvas px-2 text-sm"
        />
        <button type="button" className={btn} disabled={index === 0} onClick={() => onChange(moveCard(cards, index, -1))} aria-label="Pindah ke atas" title="Pindah ke atas">
          ↑
        </button>
        <button type="button" className={btn} disabled={index === cards.length - 1} onClick={() => onChange(moveCard(cards, index, 1))} aria-label="Pindah ke bawah" title="Pindah ke bawah">
          ↓
        </button>
        <button type="button" className={`${btn} text-crit`} onClick={() => onChange(cards.filter((_, k) => k !== index))}>
          Hapus
        </button>
      </div>
      {GROUPS.map((g) => (
        <fieldset key={g.group} className="flex flex-wrap items-center gap-1.5">
          <legend className="sr-only">{g.label}</legend>
          <span className="w-[5.5rem] shrink-0 text-xs font-semibold text-muted">{g.label}</span>
          {g.params.map((prm) => {
            const on = card.params.includes(prm.id);
            const blocked = !canAddParam(card.params, prm.id);
            return (
              <button
                key={prm.id}
                type="button"
                aria-pressed={on}
                disabled={blocked}
                title={blocked ? 'Maks. 2 satuan per kartu' : undefined}
                onClick={() => patch({ params: toggleParam(card.params, prm.id) })}
                className={`inline-flex h-8 items-center gap-1.5 r-badge border px-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 ${
                  on ? 'border-ink bg-panel font-semibold' : 'border-line bg-canvas text-muted hover:bg-panel'
                }`}
              >
                <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: prm.color }} aria-hidden="true" />
                {prm.label.replace(/^(Suhu|Kelembaban) | (PLN|PZEM)$/g, '')}
                {prm.unit ? <span className="text-muted">{prm.unit}</span> : null}
              </button>
            );
          })}
        </fieldset>
      ))}
    </div>
  );
}
