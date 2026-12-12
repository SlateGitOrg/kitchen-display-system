import { useState } from 'react';
import { DEFAULT_KITCHEN } from '../core/menu.js';
import { createTicket } from './api.js';
import { PassViewScreen, StationView } from './views.js';
import { TicketEntry } from './TicketEntry.js';

type Tab = 'pass' | 'station' | 'entry';

export function App() {
  const [tab, setTab] = useState<Tab>('pass');
  const [station, setStation] = useState('grill');
  const stations = Object.keys(DEFAULT_KITCHEN.stations).sort();

  return (
    <main>
      <nav aria-label="screens">
        <button type="button" aria-pressed={tab === 'pass'} onClick={() => setTab('pass')}>
          Pass
        </button>
        <button type="button" aria-pressed={tab === 'station'} onClick={() => setTab('station')}>
          Station
        </button>
        <button type="button" aria-pressed={tab === 'entry'} onClick={() => setTab('entry')}>
          Ticket entry
        </button>
        {tab === 'station' ? (
          <select aria-label="station" value={station} onChange={(e) => setStation(e.target.value)}>
            {stations.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        ) : null}
      </nav>
      {tab === 'pass' ? <PassViewScreen /> : null}
      {tab === 'station' ? <StationView key={station} station={station} /> : null}
      {tab === 'entry' ? (
        <TicketEntry
          onSubmit={async (input) => {
            await createTicket(input);
          }}
        />
      ) : null}
    </main>
  );
}
