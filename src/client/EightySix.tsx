import { useState } from 'react';
import { DEFAULT_KITCHEN, menuItems } from '../core/menu.js';

const MENU = menuItems(DEFAULT_KITCHEN);

export interface EightySixProps {
  onEightySix: (itemId: string) => Promise<void>;
}

/** Pull an item off the menu: new tickets with it are refused, held dishes are rejected. */
export function EightySix({ onEightySix }: EightySixProps) {
  const [item, setItem] = useState('');
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const submit = async () => {
    if (!item) return;
    try {
      await onEightySix(item);
      setStatus({ kind: 'ok', text: `86'd ${DEFAULT_KITCHEN.menu[item]?.name ?? item}.` });
      setItem('');
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : 'Could not 86.' });
    }
  };

  return (
    <div className="eighty-six">
      <select aria-label="item to 86" value={item} onChange={(e) => setItem(e.target.value)}>
        <option value="">86 an item...</option>
        {MENU.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      <button type="button" disabled={!item} onClick={() => void submit()}>
        86 item
      </button>
      {status ? (
        <p role={status.kind === 'error' ? 'alert' : 'status'} className={status.kind}>
          {status.text}
        </p>
      ) : null}
    </div>
  );
}
