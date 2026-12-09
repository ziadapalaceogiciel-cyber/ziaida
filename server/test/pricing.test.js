const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const template = JSON.parse(html.match(/<script type="__bundler\/template">\s*([\s\S]*?)\s*<\/script>/)[1]);
const source = template.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/i)[1];
class DCLogic {
  constructor(props) { this.props = props; }
  setState(update, callback) {
    const next = typeof update === 'function' ? update(this.state) : update;
    this.state = { ...this.state, ...next };
    callback?.();
  }
}
const Component = vm.runInNewContext(source + '\nComponent', {
  DCLogic, window: {}, React: { createElement: () => null }, console, setTimeout: () => {}, clearTimeout: () => {},
});

function bookingApp(rooms) {
  const app = new Component({});
  Object.assign(app.state, {
    view: 'newres', today: app.parseDMY('09/12/2026', null), weekendPct: 10,
    seasons: [], reservations: [], clients: [], transactions: [],
    rooms: rooms.map(room => ({
      no: room, type: 'Standard', price: 850, status: 'libre', floor: 1, eq: [],
    })),
    settings: { ...app.state.settings, cityTax: 30, tva: 10 },
    rf: {
      ...app.state.rf, client: 'Client fictif', arr: '10/12/2026', dep: '12/12/2026',
      roomsSel: rooms, adults: 2, deposit: 200,
    },
  });
  return app;
}

test('estimate, confirmation and checkout retain exact lodging across weekend rates', () => {
  const app = bookingApp(['101']);
  const estimate = app.safeRenderVals();
  app.submitResa();
  const booking = app.state.reservations[0];
  assert.equal(booking.lodgingSubtotal, 1785);
  assert.equal(booking.price, 893);
  assert.equal(estimate.nrSumBase, app.fmt(1785));
  const bill = app.resaTotal(booking);
  assert.equal(bill.nuits, 1785);
  assert.equal(estimate.nrSumTotal, app.fmt(bill.brut));
  assert.equal(estimate.nrSumBalance, app.fmt(bill.total));
  assert.match(app.lodgingCaption(booking), /tarifs selon les dates/);
  let confirmation;
  app.printDoc2 = value => { confirmation = value; };
  app.printConfirmation(booking);
  assert.ok(confirmation.includes(app.fmt(1785)));
  assert.ok(!confirmation.includes(app.fmt(1786)));
});

test('group pricing totals use the same tax and discount calculation after saving', () => {
  const app = bookingApp(['101', '102']);
  app.state.rf.discount = 12;
  app.state.rf.tvaExempt = true;
  const estimate = app.safeRenderVals();
  app.submitResa();
  const bookings = app.state.reservations;
  assert.equal(bookings.length, 2);
  assert.equal(bookings[0].deposit + bookings[1].deposit, 200);
  const bill = app.groupResaTotal(bookings);
  assert.equal(bill.nuits, 3570);
  assert.equal(bill.tva, 0);
  assert.equal(bill.taxe, 120);
  assert.equal(estimate.nrSumTotal, app.fmt(bill.brut));
  assert.equal(estimate.nrSumBalance, app.fmt(bill.total));
});

test('legacy bookings retain their historical nightly amount', () => {
  const app = bookingApp(['101']);
  const historic = { nights: 2, price: 893, folio: [], adults: 2, deposit: 200 };
  assert.equal(app.resaTotal(historic).nuits, 1786);
  assert.equal(app.lodgingCaption(historic), `2 nuits × ${app.fmt(893)}`);
});

test('impossible or omitted dates do not silently schedule a different stay', () => {
  const app = bookingApp(['101']);
  assert.equal(app.parseDMY('31/02/2027', null), null);
  assert.equal(app.parseDMY('29/02/2028', null), app.serialFromDate(new Date(2028, 1, 29)));
  app.state.rf.arr = '';
  app.submitResa();
  assert.equal(app.state.reservations.length, 0);
  app.state.rf.arr = '31/02/2027';
  app.submitResa();
  assert.equal(app.state.reservations.length, 0);
});

test('same-day arrival selected through the form is respected', () => {
  const app = bookingApp(['101']);
  app.safeRenderVals().rf.setArr({ target: { value: '2026-12-09' } });
  app.setRf('roomsSel', ['101']);
  app.submitResa();
  assert.equal(app.state.reservations[0].arr, app.state.today);
});
