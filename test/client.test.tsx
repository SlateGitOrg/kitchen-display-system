// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireAB, MINI_KITCHEN, rig } from './fixtures.js';
import { formatDuration } from '../src/client/format.js';
import { PassScreen } from '../src/client/PassScreen.js';
import { StationScreen } from '../src/client/StationScreen.js';
import { EightySix } from '../src/client/EightySix.js';
import { TicketEntry } from '../src/client/TicketEntry.js';
import { passView, stationQueue } from '../src/core/views.js';

let now = 0;
const clock = () => now;

function fryerSteps() {
  const r = rig(MINI_KITCHEN);
  fireAB(r);
  return { r, steps: stationQueue(r.doc, MINI_KITCHEN, 'fryer', 0).next };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  now = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('formatDuration', () => {
  it('writes m:ss and h:mm:ss', () => {
    expect(formatDuration(560)).toBe('9:20');
    expect(formatDuration(5)).toBe('0:05');
    expect(formatDuration(3725)).toBe('1:02:05');
    expect(formatDuration(-4)).toBe('0:00');
  });
});

describe('StationScreen', () => {
  it('counts down to a step and moves it to Start now when its time comes', () => {
    const { steps } = fryerSteps();
    now = 100;
    render(<StationScreen station="fryer" steps={steps} clock={clock} onBump={() => {}} />);
    const b = screen.getByRole('listitem', { name: 'Fries, table B' });
    expect(within(b).getByText('Start in 9:20')).toBeInTheDocument();

    now = 660;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    const nowRows = screen.getAllByRole('listitem', { name: 'Fries, table B' });
    expect(within(nowRows[0] as HTMLElement).getByText('Start now')).toBeInTheDocument();
    expect(screen.queryByText(/Start in/)).not.toBeInTheDocument();
  });

  it('lists the due step under Start now and the later one under Next at t = 360', () => {
    const { steps } = fryerSteps();
    now = 360;
    render(<StationScreen station="fryer" steps={steps} clock={clock} onBump={() => {}} />);
    expect(screen.getByRole('listitem', { name: 'Fries, table A' })).toHaveTextContent('Start now');
    expect(screen.getByRole('listitem', { name: 'Fries, table B' })).toHaveTextContent(
      'Start in 5:00',
    );
  });

  it('bumps the focused step when b is pressed, and only then', async () => {
    const { steps } = fryerSteps();
    now = 400;
    vi.useRealTimers();
    const onBump = vi.fn();
    const user = userEvent.setup();
    render(<StationScreen station="fryer" steps={steps} clock={clock} onBump={onBump} />);
    await user.keyboard('b');
    expect(onBump).not.toHaveBeenCalled();
    await user.click(screen.getByRole('listitem', { name: 'Fries, table A' }));
    await user.keyboard('b');
    expect(onBump).toHaveBeenCalledTimes(1);
    expect(onBump).toHaveBeenCalledWith('t1-c1-d2-a0-s0');
  });

  it('bumps with the button too', async () => {
    const { steps } = fryerSteps();
    now = 700;
    vi.useRealTimers();
    const onBump = vi.fn();
    render(<StationScreen station="fryer" steps={steps} clock={clock} onBump={onBump} />);
    const row = screen.getByRole('listitem', { name: 'Fries, table B' });
    await userEvent.setup().click(within(row).getByRole('button', { name: /Bump/ }));
    expect(onBump).toHaveBeenCalledWith('t2-c1-d2-a0-s0');
  });

  it('disables Bump and ignores b for a step that is not due yet', async () => {
    const { steps } = fryerSteps();
    now = 400;
    vi.useRealTimers();
    const onBump = vi.fn();
    const user = userEvent.setup();
    render(<StationScreen station="fryer" steps={steps} clock={clock} onBump={onBump} />);
    const row = screen.getByRole('listitem', { name: 'Fries, table B' });
    expect(within(row).getByRole('button', { name: /Bump/ })).toBeDisabled();
    await user.click(row);
    await user.keyboard('b');
    expect(onBump).not.toHaveBeenCalled();
  });

  it('says so when nothing is due', () => {
    render(<StationScreen station="grill" steps={[]} clock={clock} onBump={() => {}} />);
    expect(screen.getByText('Nothing due')).toBeInTheDocument();
  });
});

describe('PassScreen', () => {
  it('orders courses by ready time and shows a countdown and progress', () => {
    const { r } = fryerSteps();
    now = 100;
    render(<PassScreen courses={passView(r.doc, now).courses} clock={clock} />);
    const courses = screen.getAllByRole('listitem').filter((li) => li.className === 'course');
    expect(courses.map((c) => c.querySelector('strong')?.textContent)).toEqual([
      'Table A, course 1',
      'Table B, course 1',
    ]);
    expect(within(courses[0] as HTMLElement).getByText('Ready in 8:20')).toBeInTheDocument();
    expect(within(courses[1] as HTMLElement).getByText('Ready in 13:20')).toBeInTheDocument();
    expect(screen.getAllByText('0/1 steps')).toHaveLength(4);
  });

  it('fires a held course and remakes a dish from the pass', async () => {
    vi.useRealTimers();
    const { r } = fryerSteps();
    const onFire = vi.fn();
    const onRemake = vi.fn();
    const view = passView(r.doc, 0);
    const held = [
      { ticketId: 't9', table: 'H', n: 2, dishes: [{ id: 't9-c2-d1', name: 'Steak' }] },
    ];
    render(
      <PassScreen
        courses={view.courses}
        held={held}
        clock={clock}
        onFire={onFire}
        onRemake={onRemake}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Fire course' }));
    expect(onFire).toHaveBeenCalledWith('t9', 2);
    await user.click(screen.getByRole('button', { name: 'Remake Fries, table A' }));
    expect(onRemake).toHaveBeenCalledWith('t1-c1-d2');
  });

  it('flags a course whose ready time slipped', () => {
    const { r } = fryerSteps();
    const courses = passView(r.doc, 0).courses.map((c) =>
      c.table === 'A' ? { ...c, delayedBy: 540 } : c,
    );
    render(<PassScreen courses={courses} clock={clock} />);
    expect(screen.getByText('Delayed 9:00')).toBeInTheDocument();
  });
});

describe('TicketEntry', () => {
  it('sends the table and the dishes of each course', async () => {
    vi.useRealTimers();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<TicketEntry onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText(/table/i), 'T7');
    await user.selectOptions(screen.getAllByRole('combobox')[0] as HTMLElement, 'sirloin');
    await user.click(screen.getByRole('button', { name: /send/i }));
    expect(onSubmit).toHaveBeenCalledWith({ table: 'T7', courses: [['sirloin']] });
    expect(await screen.findByText('Sent T7.')).toBeInTheDocument();
  });

  it('refuses an empty ticket and shows the server error', async () => {
    vi.useRealTimers();
    const onSubmit = vi.fn().mockRejectedValue(new Error("86'd: sirloin"));
    const user = userEvent.setup();
    render(<TicketEntry onSubmit={onSubmit} />);
    await user.click(screen.getByRole('button', { name: /send/i }));
    expect(screen.getByText('Enter a table and at least one dish.')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/table/i), 'T8');
    await user.selectOptions(screen.getAllByRole('combobox')[0] as HTMLElement, 'sirloin');
    await user.click(screen.getByRole('button', { name: /send/i }));
    expect(await screen.findByText("86'd: sirloin")).toBeInTheDocument();
  });
});

describe('EightySix', () => {
  it('86s the chosen item and shows a refusal', async () => {
    vi.useRealTimers();
    const onEightySix = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('no such item'));
    const user = userEvent.setup();
    render(<EightySix onEightySix={onEightySix} />);
    expect(screen.getByRole('button', { name: '86 item' })).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('item to 86'), 'sirloin');
    await user.click(screen.getByRole('button', { name: '86 item' }));
    expect(onEightySix).toHaveBeenCalledWith('sirloin');
    expect(await screen.findByText(/^86'd /)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('item to 86'), 'sirloin');
    await user.click(screen.getByRole('button', { name: '86 item' }));
    expect(await screen.findByText('no such item')).toBeInTheDocument();
  });
});
