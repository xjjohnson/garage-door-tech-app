import { customerOptions, inShort } from '../screens/CustomerViewScreen';
import type { Ticket, TicketLine } from '../lib/ticket';
import { canMoveShown, laborAndParts, moveShown } from '../lib/ticketSections';

const line = (id: string, kind: TicketLine['kind'], over: Partial<TicketLine> = {}): TicketLine => ({ id, name: id, qty: 1, unitCents: 1000, kind, ...over });
const ids = (t: Pick<Ticket, 'lines'>) => t.lines.map((l) => l.id).join(' ');

describe('Labor and Parts lists on the ticket', () => {
  const t: Ticket = { lines: [line('l1', 'service'), line('n1', 'note'), line('p1', 'material'), line('n2', 'note'), line('l2', 'service'), line('p2', 'material')] };

  it('keeps each note with the line before it', () => {
    const { labor, parts } = laborAndParts(t.lines);
    expect(ids({ lines: labor })).toBe('l1 n1 l2');
    expect(ids({ lines: parts })).toBe('p1 n2 p2');
  });

  it('moves a line past the next one in its own list, notes along with it', () => {
    const down = moveShown(t, 'p1', 1);
    expect(ids({ lines: laborAndParts(down.lines).parts })).toBe('p2 p1 n2');
    expect(ids({ lines: laborAndParts(down.lines).labor })).toBe('l1 n1 l2');
    expect(ids({ lines: laborAndParts(moveShown(t, 'l2', -1).lines).labor })).toBe('l2 l1 n1');
    expect(moveShown(t, 'p1', 1).lines).toHaveLength(6);
  });

  it("can't move past the ends of its list, even with the other list's lines beyond", () => {
    expect(canMoveShown(t, 'p1', -1)).toBe(false);
    expect(canMoveShown(t, 'l2', 1)).toBe(false);
    expect(moveShown(t, 'p1', -1)).toBe(t);
  });
});

describe('what the customer sees', () => {
  const opt = (id: string, cents: number, over: Partial<Ticket> = {}): Ticket => ({ id, title: id, lines: [line(`${id}-a`, 'service', { unitCents: cents })], ...over });
  it('lists open options with something priced, cheapest first', () => {
    const job = { ticket: opt('Best', 90000), estimates: [opt('Good', 15000), opt('Gone', 100, { declinedAt: 5 }), { ...opt('Empty', 0), lines: [] }] };
    expect(customerOptions(job, '8.25').map((o) => [o.name, o.total, o.exact])).toEqual([['Good', 15000, false], ['Best', 90000, false]]);
  });
  it('sums an option up in one line', () => {
    expect(inShort({ lines: [line('Springs', 'material', { qty: 2 }), line('hi', 'note'), line('Labor', 'service')] })).toBe('2 × Springs and Labor');
    expect(inShort({ lines: ['a', 'b', 'c', 'd', 'e'].map((x) => line(x, 'material')) })).toBe('a, b, c and 2 more');
  });
});
