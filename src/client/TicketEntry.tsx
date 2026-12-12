import { useState, type FormEvent } from 'react';
import { menuItems } from '../core/menu.js';
import { DEFAULT_KITCHEN } from '../core/menu.js';
import type { TicketInput } from './api.js';

export interface TicketEntryProps {
  onSubmit: (ticket: TicketInput) => Promise<void>;
}

const MENU = menuItems(DEFAULT_KITCHEN);

/** Take a table's order: dishes per course, then send it to the kitchen. */
export function TicketEntry({ onSubmit }: TicketEntryProps) {
  const [table, setTable] = useState('');
  const [courses, setCourses] = useState<string[][]>([[]]);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const addDish = (course: number, itemId: string) => {
    if (!itemId) return;
    setCourses((cs) => cs.map((c, i) => (i === course ? [...c, itemId] : c)));
  };
  const removeDish = (course: number, at: number) =>
    setCourses((cs) => cs.map((c, i) => (i === course ? c.filter((_, j) => j !== at) : c)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const filled = courses.filter((c) => c.length > 0);
    if (!table.trim() || filled.length === 0) {
      setStatus({ kind: 'error', text: 'Enter a table and at least one dish.' });
      return;
    }
    try {
      await onSubmit({ table: table.trim(), courses: filled });
      setStatus({ kind: 'ok', text: `Sent ${table.trim()}.` });
      setTable('');
      setCourses([[]]);
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : 'Could not send.' });
    }
  };

  return (
    <form className="screen" onSubmit={submit} aria-label="ticket entry">
      <h2>New ticket</h2>
      <label>
        Table
        <input value={table} onChange={(e) => setTable(e.target.value)} />
      </label>
      {courses.map((dishes, ci) => (
        <fieldset key={ci}>
          <legend>Course {ci + 1}</legend>
          <ul>
            {dishes.map((id, di) => (
              <li key={di}>
                {DEFAULT_KITCHEN.menu[id]?.name ?? id}{' '}
                <button type="button" onClick={() => removeDish(ci, di)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <select
            aria-label={`Add dish to course ${ci + 1}`}
            value=""
            onChange={(e) => addDish(ci, e.target.value)}
          >
            <option value="">Add a dish...</option>
            {MENU.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </fieldset>
      ))}
      <button type="button" onClick={() => setCourses((cs) => [...cs, []])}>
        Add course
      </button>
      <button type="submit">Send ticket</button>
      {status ? (
        <p role={status.kind === 'error' ? 'alert' : 'status'} className={status.kind}>
          {status.text}
        </p>
      ) : null}
    </form>
  );
}
