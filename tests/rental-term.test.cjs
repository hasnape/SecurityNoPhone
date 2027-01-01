// Non-network regression tests: dates, price tiers and fixed package quantities.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const source = readFileSync(join(__dirname, '..', 'js', 'order-form.js'), 'utf8');
const begin = source.indexOf('  const OFFER_CONFIG = Object.freeze(');
const end = source.indexOf('  function showElement(', begin);
assert.ok(begin > 0 && end > begin, 'Source pricing/date functions must be accessible');
const funcs = vm.runInNewContext(source.slice(begin, end) +
  '\n({ OFFER_CONFIG, NOTICE_DAYS, EVENT_DEPOSIT_PERCENT, calculateEventDeposit, DEPOSIT_TIERS, calculateDeposit, AGENT_DAY_RATE, MAX_AGENT_HOURS, CUSTOM_EVENT_FLOOR, rentalDurationPercent, customRentalReference, calculateAgentCharge, addCalendarDays, franceTodayISO, earliestRequestDate, purchaseUnitPrice, replacementUnitPrice });');
const { OFFER_CONFIG, NOTICE_DAYS, EVENT_DEPOSIT_PERCENT, calculateEventDeposit, DEPOSIT_TIERS, calculateDeposit, AGENT_DAY_RATE, MAX_AGENT_HOURS, CUSTOM_EVENT_FLOOR, rentalDurationPercent, customRentalReference, calculateAgentCharge,
        addCalendarDays, franceTodayISO, earliestRequestDate,
        purchaseUnitPrice, replacementUnitPrice } = funcs;

test('Calendar notice depends on quantity from the Paris date', () => {
  assert.equal(NOTICE_DAYS, 30);
  for (const n of [1,10,49,92,97,99,100]) assert.equal(earliestRequestDate(n),addCalendarDays(franceTodayISO(),5));
  for (const n of [101,182,605,1000,undefined,NaN]) assert.equal(earliestRequestDate(n),addCalendarDays(franceTodayISO(),30));
  assert.equal(addCalendarDays('2026-12-29', 5), '2027-01-03');
  assert.equal(addCalendarDays('2026-11-18', 30), '2026-12-18');
  assert.ok(addCalendarDays('2026-11-18', 29) < addCalendarDays('2026-11-18', 30));
});
test('invalid dates and day-month rollover are handled', () => {
  assert.equal(addCalendarDays('2026-12-15', 30), '2027-01-14');
  assert.equal(addCalendarDays('2028-02-28', 1), '2028-02-29');
  for (const input of ['', '2026-13-01', '2026-02-30', 'bad']) {
    assert.equal(addCalendarDays(input, 30), null);
  }
});
test('approved event prices and quantities cannot drift', () => {
  const expected = [
    ['event_mini', 49, 69], ['event_essentiel', 97, 109],
    ['event_confort', 182, 189], ['event_grand', 303, 299],
    ['event_prestige', 484, 449]
  ];
  expected.forEach(([key, quantity, price]) => {
    assert.equal(OFFER_CONFIG[key].type, 'event');
    assert.equal(OFFER_CONFIG[key].quantity, quantity);
    assert.equal(OFFER_CONFIG[key].price, price);
  });
});
test('retired professional monthly packages are absent from the offer configuration', () => {
  for (const key of ['pro_education','pro_starter','pro_business','pro_entreprise']) assert.equal(OFFER_CONFIG[key], undefined);
  assert.doesNotMatch(source, /monthlyPrice|minMonths/);
});
test('fixed event deposit is 25% of pack rental price', () => {
  assert.equal(EVENT_DEPOSIT_PERCENT, 25);
  for (const [key, expected] of [['event_mini',17.25], ['event_essentiel',27.25], ['event_confort',47.25], ['event_grand',74.75], ['event_prestige',112.25]]) {
    assert.equal(calculateEventDeposit(OFFER_CONFIG[key].price), expected, key);
  }
  assert.equal(calculateEventDeposit(-1), null);
});

test('sales tiers, replacements and progressive refundable deposit', () => {
  const prices = [[49, 5.9], [50, 5.9], [99, 5.9], [100, 5.5],
                  [182, 5.5], [299, 5.5], [300, 4.9], [484, 4.9], [605, 4.9]];
  prices.forEach(([quantity, rate]) => {
    assert.equal(purchaseUnitPrice(quantity), rate);
    assert.equal(replacementUnitPrice(quantity), rate);
  });
  assert.equal(OFFER_CONFIG.achat.minQuantity, 50);
  assert.deepEqual(Array.from(DEPOSIT_TIERS, tier => [tier.upTo, tier.cents]),
    [[49, 150], [99, 140], [299, 125], [Infinity, 110]]);
  const deposits = [[1,1.5],[10,15],[37,55.5],[49,73.5],[50,74.9],
    [97,140.7],[99,143.5],[100,144.75],[182,247.25],
    [299,393.5],[300,394.6],[303,397.9],[484,597],[605,730.1]];
  for (const [quantity, expected] of deposits) {
    assert.equal(calculateDeposit(quantity), expected, quantity + ' pouches');
  }
  for (let quantity = 1; quantity < 1000; quantity++) {
    assert.ok(calculateDeposit(quantity + 1) > calculateDeposit(quantity),
      'adding a pouch cannot reduce total deposit');
  }
  for (const quantity of [0, -1, 1.5, Infinity, NaN, '49']) {
    assert.equal(calculateDeposit(quantity), null);
  }
});
test('all service requests require dates, without automatic booking', () => {
  assert.match(source, /targetInput\.required = dated/);
  assert.match(source, /startInput\.required = usesRentalDates/);
  assert.match(source, /endInput\.required = usesRentalDates/);
  assert.match(source, /const earliest = earliestRequestDate\(quantity\)/);
  assert.match(source, /start < earliest/);
  assert.match(source, /requested < earliest/);
  assert.match(source, /form\.addEventListener\('submit'/);
});

test('agent price is EUR 100 incl. VAT per person and on-site day, up to 7 hours', () => {
  assert.equal(AGENT_DAY_RATE, 100);
  assert.equal(MAX_AGENT_HOURS, 7);
  assert.equal(calculateAgentCharge(1, 1), 100);
  assert.equal(calculateAgentCharge(2, 1), 200);
  assert.equal(calculateAgentCharge(2, 3), 600);
  for (const [agents, days] of [[0, 1], [-1, 1], [1, 0], [1.5, 1], [1, 365.5], [21, 1], [1, 366]]) {
    assert.equal(calculateAgentCharge(agents, days), null);
  }
  assert.match(source, /100 EUR|AGENT_DAY_RATE = 100/);
  assert.match(source, /agentZoneInput\?\.value === 'hors_lyon'/);
  assert.match(source, /Déplacement en supplément, logement si nécessaire/);
});

test('custom rentals retain freely selectable quantity and duration and use a common daily grid', () => {
  assert.equal(OFFER_CONFIG.location_particulier.type, 'custom_event');
  assert.equal(OFFER_CONFIG.location_pro.type, 'custom_professional');
  assert.equal(OFFER_CONFIG.location_particulier.quantity, undefined);
  assert.equal(OFFER_CONFIG.location_pro.quantity, undefined);
  assert.equal(OFFER_CONFIG.location_particulier.price, undefined);
  assert.equal(OFFER_CONFIG.location_pro.monthlyPrice, undefined);
  assert.match(source, /const customRental = offer\?\.type === 'custom_event' \|\| offer\?\.type === 'custom_professional'/);
  assert.match(source, /const usesRentalDates = customRental/);
  assert.match(source, /quantityInput\.min = customRental \? '10'/);
  assert.match(source, /customRental && quantityInput\) quantityInput\.value = '10'/);
  assert.match(source, /custom_rental_dates_order/);
  assert.match(source, /const caution = awaitingDates \? null : eventRate\s*\? calculateEventDeposit\(dayRate \? customReference\.estimate : offer\.price\)\s*:\s*\(customRental \? calculateDeposit\(quantity\) : 0\)/);
  assert.match(source, /function customRentalReference\(quantity, startISO, endISO\)/);
  assert.match(source, /custom_rental_price_pending/);
  assert.match(source, /const pricedSubtotal = total !== null/);
  assert.match(source, /const valid = quantityOk && datesOk && agentValid/);
});

test('custom reference uses approved daily grid and degressive additional days', () => {
  assert.deepEqual(Array.from(CUSTOM_EVENT_FLOOR, x => [x.upTo, x.amount]),
    [[49, 69], [97, 109], [182, 189], [303, 299], [484, 449]]);
  for (const [quantity, amount] of [[10, 69], [49, 69], [50, 109],
     [92, 109], [93, 109], [97, 109], [98, 189], [182, 189],
     [183, 299], [303, 299], [304, 449], [484, 449]]) {
    assert.equal(customRentalReference(quantity, '2099-01-01', '2099-01-01').estimate,
      amount, quantity + ' pouches one day');
  }
  assert.deepEqual([1,2,3,4,7,8,30,31,90].map(rentalDurationPercent), [100,140,180,200,260,265,375,380,675]);
  assert.equal(rentalDurationPercent(0), null);
  assert.equal(rentalDurationPercent(1.5), null);
  assert.equal(customRentalReference(182, '2099-01-01', '2099-01-02').estimate, 264.6);
  assert.equal(customRentalReference(182, '2099-01-01', '2099-01-03').estimate, 340.2);
  assert.equal(customRentalReference(182, '2099-01-01', '2099-01-07').estimate, 491.4);
  assert.equal(customRentalReference(182, '2099-01-01', '2099-01-30').estimate, 708.75);
  assert.equal(customRentalReference(182, '2099-01-01', '2099-01-31').estimate, 718.2);
  assert.equal(customRentalReference(182, '2099-01-01', '2099-03-31').estimate, 1275.75);
  assert.equal(customRentalReference(363, '2099-01-01', '2099-03-31').estimate, 3030.75);
  assert.equal(customRentalReference(10, '2099-01-01', '2099-03-31').estimate, 465.75);
});

test('large volumes use the extended daily rate and invalid inputs remain unpriced', () => {
  assert.equal(customRentalReference(9, '2099-01-01', '2099-01-01'), null);
  assert.equal(customRentalReference(10.5, '2099-01-01', '2099-01-01'), null);
  const fiveHundred = customRentalReference(500, '2099-01-01', '2099-01-01');
  assert.equal(fiveHundred.estimate, 463.88);
  assert.equal(customRentalReference(485, '2099-01-01', '2099-01-01').estimate, 449.93);
  assert.equal(customRentalReference(606, '2099-01-01', '2099-01-01').estimate, 562.46);
  assert.equal(customRentalReference(1000, '2099-01-01', '2099-01-01').estimate, 928.88);
  assert.equal(customRentalReference(1000, '2099-01-01', '2099-01-02').estimate, 1300.43);
  assert.equal(customRentalReference(1000, '2099-01-01', '2099-01-07').estimate, 2415.09);
  assert.equal(customRentalReference(10000, '2099-01-01', '2099-01-01').estimate, 9298.88);
  assert.equal(customRentalReference(Number.MAX_SAFE_INTEGER, '2099-01-01', '2099-01-01').estimate, null);
  assert.equal(customRentalReference(10, '2099-01-02', '2099-01-01').estimate, null);
  assert.equal(customRentalReference(10, '', '').estimate, null);
  assert.equal(customRentalReference(10, '2099-01-01', '2099-01-01').days, 1);
});
