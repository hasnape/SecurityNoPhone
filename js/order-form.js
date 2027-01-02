// SecurityNoPhone — offres publiques et validation des dates.
// Client-side validation only: every request is rechecked manually before confirmation.
(function () {
  'use strict';
  const OFFER_CONFIG = Object.freeze({
    event_mini: { type: 'event', quantity: 49, price: 69 },
    event_essentiel: { type: 'event', quantity: 97, price: 109 },
    event_confort: { type: 'event', quantity: 182, price: 189 },
    event_grand: { type: 'event', quantity: 303, price: 299 },
    event_prestige: { type: 'event', quantity: 484, price: 449 },
    // Custom rentals use one daily grid, a duration discount and an uncapped volume extension.
    location_personnalisee: { type: 'custom_rental' },
    achat: { type: 'purchase', minQuantity: 50 },
    special_event: { type: 'custom' }
  });
  // Calendar days in Paris. This is a notice period, not a stock promise.
  const NOTICE_DAYS = 30;
  const SHORT_NOTICE_DAYS = 5;
  const SHORT_NOTICE_LIMIT = 100;
  function noticeDays(quantity) {
    return Number.isSafeInteger(quantity) && quantity > 0 && quantity <= SHORT_NOTICE_LIMIT
      ? SHORT_NOTICE_DAYS : NOTICE_DAYS;
  }
  // Other rentals use progressive deposits.
  // Event packs and equivalent one-day requests use 25% of the base rental price, excluding staff and extras.
  const EVENT_DEPOSIT_PERCENT = 25;
  function calculateEventDeposit(price) {
    if (!Number.isFinite(price) || price < 0) return null;
    return Math.round(price * EVENT_DEPOSIT_PERCENT) / 100;
  }
  // Rates apply only to incremental units: thresholds never reduce total deposit.
  const DEPOSIT_TIERS = Object.freeze([
    { upTo: 49, cents: 150 },
    { upTo: 99, cents: 140 },
    { upTo: 299, cents: 125 },
    { upTo: Infinity, cents: 110 }
  ]);
  function calculateDeposit(quantity) {
    if (!Number.isSafeInteger(quantity) || quantity < 1) return null;
    let remaining = quantity;
    let previous = 0;
    let cents = 0;
    for (const tier of DEPOSIT_TIERS) {
      const width = tier.upTo - previous;
      const count = Math.min(remaining, width);
      cents += count * tier.cents;
      remaining -= count;
      previous = tier.upTo;
      if (remaining === 0) break;
    }
    return cents / 100;
  }
  const AGENT_DAY_RATE = 100; // EUR per agent per on-site day, up to 7 hours (flat fee).
  const MAX_AGENT_HOURS = 7;

  const CUSTOM_EVENT_FLOOR = Object.freeze([
    { upTo: 49, amount: 69 },
    { upTo: 97, amount: 109 },
    { upTo: 182, amount: 189 },
    { upTo: 303, amount: 299 },
    { upTo: 484, amount: 449 }
  ]);
  // One uniform daily grid; each additional day costs a fraction of the base
  // daily pack, never a percentage of the accumulated total.
  function rentalDurationPercent(days) {
    if (!Number.isSafeInteger(days) || days < 1) return null;
    return 100 + 40 * Math.min(2, days - 1) +
      20 * Math.max(0, Math.min(4, days - 3)) + 5 * Math.max(0, days - 7);
  }
  const EXTRA_POUCH_CENTS = 93;
  function customRentalReference(quantity, startISO, endISO) {
    if (!Number.isSafeInteger(quantity) || quantity < 10) return null;
    const event = CUSTOM_EVENT_FLOOR.find(band => quantity <= band.upTo);
    const reference = { estimate: null, days: null };
    const start = addCalendarDays(startISO, 0), end = addCalendarDays(endISO, 0);
    if (!start || !end || end < start) return reference;
    reference.days = Math.round((Date.parse(end + 'T00:00:00Z') -
      Date.parse(start + 'T00:00:00Z')) / 86400000) + 1;
    const percent = rentalDurationPercent(reference.days);
    // Extend Prestige at 0.93 EUR per additional unit. Round once to a cent.
    const last = CUSTOM_EVENT_FLOOR[CUSTOM_EVENT_FLOOR.length - 1];
    const baseCents = event ? event.amount * 100
      : last.amount * 100 + (quantity - last.upTo) * EXTRA_POUCH_CENTS;
    const scaled = percent === null ? null : baseCents * percent;
    if (Number.isSafeInteger(scaled)) reference.estimate = Math.round(scaled / 100) / 100;
    return reference;
  }

  function calculateAgentCharge(agentCount, interventionDays) {
    if (!Number.isInteger(agentCount) || agentCount < 1 || agentCount > 20 ||
        !Number.isInteger(interventionDays) || interventionDays < 1 || interventionDays > 365) {
      return null;
    }
    return agentCount * interventionDays * AGENT_DAY_RATE;
  }

  function formatCurrency(locale, value, currency) {
    try {
      return new Intl.NumberFormat(locale || 'fr-FR', {
        style: 'currency', currency: currency || 'EUR'
      }).format(value);
    } catch (_) {
      return value.toFixed(2) + ' €';
    }
  }

  // Calendar dates, deliberately processed in UTC to avoid DST issues.
  function addCalendarDays(dateISO, days) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO || '');
    if (!match) return null;
    const year = Number(match[1]), month = Number(match[2]) - 1, day = Number(match[3]);
    const initial = new Date(Date.UTC(year, month, day));
    if (initial.getUTCFullYear() !== year ||
        initial.getUTCMonth() !== month || initial.getUTCDate() !== day) return null;
    initial.setUTCDate(initial.getUTCDate() + days);
    return initial.toISOString().slice(0, 10);
  }

  function franceTodayISO() {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    const fields = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return fields.year + '-' + fields.month + '-' + fields.day;
  }

  function earliestRequestDate(quantity) {
    return addCalendarDays(franceTodayISO(), noticeDays(quantity));
  }

  function purchaseUnitPrice(quantity) {
    if (quantity >= 300) return 4.90;
    if (quantity >= 100) return 5.50;
    return 5.90;
  }

  function replacementUnitPrice(quantity) {
    return purchaseUnitPrice(quantity);
  }

  function showElement(element, visible) {
    if (!element) return;
    element.classList.toggle('d-none', !visible);
    element.querySelectorAll('input, select, textarea').forEach(input => {
      input.disabled = !visible;
      if (!visible) input.setCustomValidity('');
    });
  }

  function showError(input, container, message) {
    if (input) {
      input.setCustomValidity(message || '');
      input.setAttribute('aria-invalid', message ? 'true' : 'false');
    }
    if (container) {
      container.textContent = message || '';
      container.style.display = message ? 'block' : 'none';
    }
  }

  function initOrderForm(form) {
    const offerSelect = form.querySelector('#offerType');
    const model = form.querySelector('#pouchModel');
    const mixedGroup = form.querySelector('[data-mixed]');
    const windowQty = form.querySelector('#windowQty');
    const opaqueQty = form.querySelector('#opaqueQty');
    const splitError = form.querySelector('#splitError');
    const leadTime = form.querySelector('[data-lead-time]');
    const noticeHidden = form.querySelector('[name="preavis_jours"]');
    const recommendedPack = form.querySelector('[data-pack-match]');
    const quantityInput = form.querySelector('#quantity');
    const fixedQuantityHint = form.querySelector('[data-i18n="order_fixed_quantity_note"]');
    const customQuantityHint = form.querySelector('[data-custom-quantity-hint]');
    const customPricingNotice = form.querySelector('[data-custom-pricing-notice]');
    const customNoMinTermNote = form.querySelector('[data-custom-no-min-term-note]');
    const targetGroup = form.querySelector('[data-event-purchase-date]');
    const targetInput = form.querySelector('[data-requested-date]');
    const targetError = form.querySelector('[data-requested-date-error]');
    const rentalGroup = form.querySelector('[data-rental-fields]');
    const startInput = form.querySelector('[data-start-date]');
    const endInput = form.querySelector('[data-end-date]');
    const dateError = form.querySelector('#dateError');
    const quantityError = form.querySelector('#quantityError');
    const agentGroup = form.querySelector('[data-agent-options]');
    const rentalModeGroup = form.querySelector('[data-rental-mode-group]');
    const rentalMode = form.querySelector('[data-rental-mode]');
    const simulationHint = form.querySelector('[data-simulation-hint]');
    const packBaseHidden = form.querySelector('[data-pack-base-value]');
    const pricingMethodHidden = form.querySelector('[data-pricing-method-value]');
    const agentRateHidden = form.querySelector('[data-agent-rate-value]');
    const agentChargeHidden = form.querySelector('[data-agent-charge-value]');
    const agentExtrasHidden = form.querySelector('[data-agent-extras-value]');
    const agentCountInput = form.querySelector('[data-agent-count]');
    const agentDaysInput = form.querySelector('[data-agent-days]');
    const agentHoursInput = form.querySelector('[data-agent-hours]');
    const agentZoneInput = form.querySelector('[data-agent-zone]');
    const agentCityInput = form.querySelector('[data-agent-city]');
    const lodgingInput = form.querySelector('#lodgingRequired');
    const outsideLyonFields = form.querySelector('[data-outside-lyon-fields]');
    const summaryDaysCount = form.querySelector('[data-summary-days-count]');
    const summaryBase = form.querySelector('[data-summary-base]');
    const summaryAgents = form.querySelector('[data-summary-extra-agents]');
    const summaryTravel = form.querySelector('[data-summary-travel]');
    const summaryLodging = form.querySelector('[data-summary-lodging]');
    const summaryCaution = form.querySelector('[data-summary-caution]');
    const summaryTotal = form.querySelector('[data-summary-total-amount]');
    const priceDisplay = form.querySelector('[data-total-display]');
    const cautionGroup = form.querySelector('[data-caution-block]');
    const cautionHelp = form.querySelector('[data-caution-help]');
    const depositTiers = form.querySelector('[data-deposit-tiers]');
    const cautionDisplay = form.querySelector('[data-caution-display]');
    const payableGroup = form.querySelector('[data-payable-estimate-group]');
    const payableAmount = form.querySelector('[data-payable-estimate-amount]');
    const totalHidden = form.querySelector('[data-total-value]');
    const cautionHidden = form.querySelector('[data-caution-value]');
    const replacementHidden = form.querySelector('[data-replacement-price]');
    const summary = form.querySelector('[data-summary]');
    const currency = form.dataset.currency || 'EUR';
    let currentOffer = null;

    function translate(key, fallback) {
      return window.translations?.[document.documentElement.lang]?.[key] || fallback;
    }

    function format(value) {
      return formatCurrency(document.documentElement.lang || 'fr-FR', value, currency);
    }

    function validateModel(quantity) {
      const mixed = model?.value === 'mixte';
      showElement(mixedGroup, mixed);
      if (!windowQty || !opaqueQty) return true;
      windowQty.required = mixed;
      windowQty.max = String(Math.max(1, quantity - 1));
      const count = Number(windowQty.value);
      const ok = !mixed || (Number.isSafeInteger(count) && count > 0 && count < quantity);
      opaqueQty.value = mixed && ok ? String(quantity - count) : '';
      showError(windowQty, splitError, ok || !windowQty.value ? '' :
        translate('split_invalid', 'Prévoyez au moins une pochette de chaque modèle.'));
      return ok;
    }

    function validateDates(offer, quantity) {
      const onlineRental = window.snfCheckoutConfig?.enabled === true && ['event','custom_rental'].includes(offer.type);
      const days = onlineRental ? 0 : noticeDays(quantity);
      const earliest = onlineRental ? franceTodayISO() : earliestRequestDate(quantity);
      const date = new Intl.DateTimeFormat(document.documentElement.lang || 'fr', {
        dateStyle: 'long', timeZone: 'UTC', calendar: 'gregory'
      }).format(new Date(earliest + 'T00:00:00Z'));
      const describe = key => translate(key, '{days} jours · {date}')
        .replace('{days}', String(days)).replace('{date}', date);
      if (leadTime) leadTime.textContent = quantity ? (onlineRental ? translate('checkout_lead_rule','Paiement selon disponibilité du stock ou à J+30 minimum, et logistique vérifiée.') : describe('earliest_date')) : '';
      if (noticeHidden) noticeHidden.value = quantity ? String(days) : '';
      if (targetInput) targetInput.min = earliest;
      if (startInput) startInput.min = earliest;
      const customRental = offer.type === 'custom_rental';
      if (endInput) endInput.min = startInput?.value && startInput.value >= earliest
        ? startInput.value
        : earliest;
      showError(targetInput, targetError, '');
      showError(endInput, dateError, '');
      showError(startInput, null, '');

      if (customRental) {
        const start = startInput?.value || '';
        const end = endInput?.value || '';
        if (!start) return false;
        if (!addCalendarDays(start, 0) || start < earliest) {
          const message = describe('booking_too_soon');
          showError(startInput, dateError, message);
          return false;
        }
        if (!end) return false;
        if (!addCalendarDays(end, 0) || end < start) {
          showError(endInput, dateError, translate('custom_rental_dates_order', 'La fin doit être le jour du début ou après.'));
          return false;
        }
        return true;
      }

      const requested = targetInput?.value || '';
      if (!requested) return false;
      if (!addCalendarDays(requested, 0)) {
        showError(targetInput, targetError, translate('booking_date_required',
          'Indiquez votre date d’événement ou de livraison souhaitée.'));
        return false;
      }
      if (requested < earliest) {
        showError(targetInput, targetError, describe('booking_too_soon'));
        return false;
      }
      return true;
    }

    function validateQuantity(offer, quantity) {
      let message = '';
      if (!Number.isSafeInteger(quantity) || quantity < 1) {
        message = translate('order_quantity_invalid', 'Indiquez un nombre entier de pochettes.');
      } else if (offer.quantity && quantity !== offer.quantity) {
        message = translate('booking_package_fixed', 'Ce forfait comporte une quantité fixe.');
      } else if ((offer.type === 'custom_rental') && quantity < 10) {
        message = translate('custom_rental_min_quantity', 'Location personnalisée : minimum 10 pochettes.');
      } else if (offer.type === 'purchase' && quantity < 50) {
        message = translate('booking_purchase_minimum', 'Achat : minimum 50 pochettes.');
      }
      showError(quantityInput, quantityError, message);
      return !message;
    }

    function refresh() {
      const offer = OFFER_CONFIG[offerSelect?.value];
      const customRental = offer?.type === 'custom_rental';
      const usesRentalDates = customRental;
      const dated = !!offer && !usesRentalDates;
      showElement(rentalGroup, usesRentalDates);
      showElement(targetGroup, dated);
      showElement(customNoMinTermNote, customRental);
      const eligibleRental = offer?.type === 'event' || usesRentalDates;
      showElement(rentalModeGroup, eligibleRental);
      showElement(fixedQuantityHint, Boolean(offer?.quantity));
      if (customQuantityHint) customQuantityHint.classList.toggle('d-none', !customRental);
      showElement(customPricingNotice, customRental);
      if (model) model.disabled = !offer;
      const withAgent = offer?.type === 'custom' || (eligibleRental && rentalMode?.value === 'avec');
      showElement(agentGroup, withAgent);
      if (startInput) startInput.required = usesRentalDates;
      if (endInput) endInput.required = usesRentalDates;
      if (targetInput) targetInput.required = dated;
      const outsideLyon = withAgent && agentZoneInput?.value === 'hors_lyon';
      showElement(outsideLyonFields, outsideLyon);
      if (agentCountInput) agentCountInput.required = withAgent;
      if (agentDaysInput) agentDaysInput.required = withAgent;
      if (agentHoursInput) agentHoursInput.required = withAgent;
      if (agentZoneInput) agentZoneInput.required = withAgent;
      if (agentCityInput) agentCityInput.required = withAgent;
      if (!outsideLyon && lodgingInput) lodgingInput.checked = false;
      if (summary) summary.classList.add('d-none');

      if (offerSelect?.value !== currentOffer) {
        currentOffer = offerSelect?.value || null;
        if (offer?.quantity && quantityInput) quantityInput.value = String(offer.quantity);
        else if (offer?.type === 'purchase' && quantityInput) quantityInput.value = '50';
        else if (customRental && quantityInput) quantityInput.value = '10';
        if (quantityInput) quantityInput.readOnly = !!offer?.quantity;
      }

      if (quantityInput) quantityInput.min = customRental ? '10' : offer?.type === 'purchase' ? '50' : '1';
      if (recommendedPack) recommendedPack.hidden = true;
      if (!offer) {
        showElement(mixedGroup, false);
        if (leadTime) leadTime.textContent = '';
        if (noticeHidden) noticeHidden.value = '';
        showError(quantityInput, quantityError, '');
        showError(targetInput, targetError, '');
        showError(endInput, dateError, '');
        showError(startInput, null, '');
        if (priceDisplay) priceDisplay.textContent = '';
        if (cautionGroup) cautionGroup.classList.add('d-none');
        if (payableGroup) payableGroup.classList.add('d-none');
        if (totalHidden) totalHidden.value = '';
        if (packBaseHidden) packBaseHidden.value = '';
        if (pricingMethodHidden) pricingMethodHidden.value = '';
        if (agentRateHidden) agentRateHidden.value = '';
        if (agentChargeHidden) agentChargeHidden.value = '';
        if (agentExtrasHidden) agentExtrasHidden.value = '';
        if (simulationHint) simulationHint.textContent = translate('order_simulation_pick',
          'Sélectionnez un pack pour afficher une estimation indicative.');
        if (cautionHidden) cautionHidden.value = '';
        if (replacementHidden) replacementHidden.value = '';
        return false;
      }

      const quantity = Number(quantityInput?.value);
      const quantityOk = validateQuantity(offer, quantity);
      const modelOk = validateModel(quantityOk ? quantity : 0);
      const datesOk = validateDates(offer, quantityOk ? quantity : 0);
      const agentCount = Number(agentCountInput?.value);
      const interventionDays = Number(agentDaysInput?.value);
      const hoursPerDay = Number(agentHoursInput?.value);
      const agentCharge = withAgent ? calculateAgentCharge(agentCount, interventionDays) : 0;
      const agentValid = !withAgent || (
        agentCharge !== null && Number.isInteger(hoursPerDay) &&
        hoursPerDay >= 1 && hoursPerDay <= MAX_AGENT_HOURS &&
        ['lyon', 'hors_lyon'].includes(agentZoneInput?.value) &&
        Boolean(agentCityInput?.value.trim())
      );
      const valid = quantityOk && datesOk && agentValid && modelOk;
      const replacement = replacementUnitPrice(quantity);
      let total = null;
      let label = '';
      const customReference = customRental && quantityOk
        ? customRentalReference(quantity, startInput?.value, endInput?.value) : null;
      const dayRate = customReference?.days === 1 && customReference.estimate != null;
      const eventRate = offer.type === 'event' || (dayRate && quantity <= 484);
      // A one-day deposit is different. Wait for both dates before showing either estimate.
      const awaitingDates = customRental && !customReference?.days;
      const caution = awaitingDates ? null : eventRate
        ? calculateEventDeposit(dayRate ? customReference.estimate : offer.price)
        : (customRental ? calculateDeposit(quantity) : 0);
      if (offer.type === 'event') {
        total = offer.price;
        label = translate('booking_event_estimate', 'Tarif événement : {price} (caution distincte)')
          .replace('{price}', format(total));
      } else if (customRental) {
        if (customReference?.estimate != null) {
          total = customReference.estimate;
          if (recommendedPack) {
            const match = Object.keys(OFFER_CONFIG).find(key => {
              const pack = OFFER_CONFIG[key];
              return pack.type === 'event' && pack.quantity >= quantity;
            });
            if (match) {
              recommendedPack.textContent = translate('pack_match', '{quantity} pochettes au tarif du pack {pack}')
                .replace('{quantity}', String(quantity))
                .replace('{pack}', translate('offer_' + match, match).split(' — ')[0]);
              recommendedPack.hidden = false;
            }
          }
          label = dayRate && quantity <= 484
            ? translate('day_price', 'Location à la journée · {price}').replace('{price}', format(total))
            : translate('custom_rental_progressive_estimate', 'Location dégressive : {quantity} pochettes, {days} jours, {price} TTC hors caution. Prix définitif sur devis.')
              .replace('{quantity}', String(quantity)).replace('{days}', String(customReference.days))
              .replace('{price}', format(total));
        } else if (awaitingDates) {
          label = translate('custom_rental_dates_pending',
            'Choisissez les dates pour estimer la location et la caution de vos {quantity} pochettes.')
            .replace('{quantity}', String(quantity));
        } else {
          label = translate('custom_rental_price_pending',
            'Location personnalisée : {quantity} pochettes, montant et conditions sur devis.')
            .replace('{quantity}', String(quantity));
        }
      } else if (offer.type === 'purchase') {
        total = quantity * purchaseUnitPrice(quantity);
        label = translate('booking_purchase_estimate',
          'Achat : {unit}/unité, total indicatif {total}, sur devis')
          .replace('{unit}', format(purchaseUnitPrice(quantity)))
          .replace('{total}', format(total));
      } else {
        label = translate('order_special_quote_only', 'Demande de devis sans paiement ni réservation immédiate.');
      }

      const pricedSubtotal = total !== null ? total + (agentCharge || 0) : null;
      const estimatedOutlay = pricedSubtotal !== null && caution !== null
        ? pricedSubtotal + caution : null;
      if (withAgent && agentCharge !== null) {
        if (customRental) {
          if (customReference?.estimate != null) {
            label = translate('custom_rental_with_agent_estimate',
              'Location estimée : {base} + agent(s) : {agents} = {total} (hors caution et frais éventuels de déplacement/logement, devis à confirmer).')
              .replace('{base}', format(total))
              .replace('{agents}', format(agentCharge))
              .replace('{total}', format(pricedSubtotal));
          } else {
            label = translate('custom_rental_agent_price_pending',
              '{quantity} pochettes : prix de location sur devis. Agents : {agents}, hors caution et frais éventuels de déplacement/logement.')
              .replace('{quantity}', String(quantity))
              .replace('{agents}', format(agentCharge));
          }
        } else if (total !== null) {
          label = translate('booking_with_agent_subtotal',
            'Pack : {base} + agents : {agents} = {total} (hors caution, déplacements et hébergement éventuel).')
            .replace('{base}', format(total))
            .replace('{agents}', format(agentCharge))
            .replace('{total}', format(pricedSubtotal));
        } else {
          label = translate('booking_agent_service_only',
            'Agents : {agents}. Pochettes, matériel et options à confirmer sur devis.')
            .replace('{agents}', format(agentCharge));
        }
      } else if (withAgent) {
        label = translate('booking_agent_invalid', 'Indiquez un nombre valide d’agents et de journées.');
      }

      if (withAgent && agentCharge !== null && summary) {
        summary.classList.remove('d-none');
        if (summaryDaysCount) summaryDaysCount.textContent = String(interventionDays);
        if (summaryBase) summaryBase.textContent = total !== null
          ? format(total) : translate('agent_summary_quote', 'Sur devis');
        if (summaryAgents) summaryAgents.textContent = format(agentCharge);
        const agentRow = summary.querySelector('[data-summary-extra-agents-row]');
        const travelRow = summary.querySelector('[data-summary-travel-row]');
        const lodgingRow = summary.querySelector('[data-summary-lodging-row]');
        if (agentRow) agentRow.classList.remove('d-none');
        if (travelRow) travelRow.classList.toggle('d-none', !outsideLyon);
        if (lodgingRow) lodgingRow.classList.toggle('d-none', !outsideLyon);
        if (summaryTravel) summaryTravel.textContent = translate('agent_summary_quote', 'Sur devis');
        if (summaryLodging) summaryLodging.textContent = lodgingInput?.checked
          ? translate('agent_summary_quote', 'Sur devis')
          : translate('agent_summary_if_needed', 'Si nécessaire : sur devis');
        if (summaryCaution) summaryCaution.textContent = caution > 0
          ? format(caution) : translate('agent_summary_quote', 'Sur devis');
        if (summaryTotal) summaryTotal.textContent = pricedSubtotal !== null
          ? format(pricedSubtotal)
          : translate('agent_summary_just_staff', '{agents} d’agents, hors matériel sur devis')
              .replace('{agents}', format(agentCharge));
      }
      if (priceDisplay) priceDisplay.textContent = quantityOk ? label : '';
      if (simulationHint) simulationHint.textContent = !quantityOk
        ? translate('order_simulation_quantity', 'Corrigez la quantité pour simuler le pack.')
        : !agentValid
          ? translate('order_simulation_agent_incomplete',
            'Pour demander un agent, renseignez ses horaires, le nombre de journées et le lieu.')
        : !datesOk
          ? translate('order_simulation_dates', 'Vérifiez les dates de votre demande.')
          : translate('order_simulation_ready', 'Estimation indicative : montant et disponibilité définitifs soumis à devis.');
      if (cautionGroup) cautionGroup.classList.toggle('d-none', !quantityOk || caution <= 0);
      if (depositTiers) depositTiers.classList.toggle('d-none', eventRate);
      if (cautionHelp) cautionHelp.textContent = eventRate
        ? translate('caution_help_event', 'Event packages: refundable deposit of 25% of the base rental price, excluding staff and extras.')
        : translate('caution_help_progressive', 'Other rentals: progressive deposit, refunded after inventory less justified deductions.');
      if (cautionDisplay && quantityOk && caution > 0) cautionDisplay.value = format(caution);
      if (payableGroup) payableGroup.classList.toggle('d-none',
        !eligibleRental || !quantityOk || !agentValid || estimatedOutlay === null);
      if (payableAmount && eligibleRental && quantityOk && agentValid &&
          estimatedOutlay !== null) payableAmount.textContent = format(estimatedOutlay);
      if (packBaseHidden) packBaseHidden.value = valid && total != null ? total.toFixed(2) : '';
      if (pricingMethodHidden) pricingMethodHidden.value = valid && customRental
        ? (eventRate ? 'Pack journalier, caution 25 %' : (customReference?.estimate != null ? 'Tarif journalier dégressif, caution progressive' : 'Location sur devis, caution progressive'))
        : '';
      if (agentRateHidden) agentRateHidden.value = valid && withAgent ? AGENT_DAY_RATE.toFixed(2) : '';
      if (agentChargeHidden) agentChargeHidden.value = valid && withAgent ? agentCharge.toFixed(2) : '';
      if (agentExtrasHidden) agentExtrasHidden.value = valid && withAgent && outsideLyon
        ? 'Déplacement en supplément, logement si nécessaire : sur devis' : '';
      // A quote-only rental must never submit a priced total.
      if (totalHidden) totalHidden.value = valid && pricedSubtotal !== null
        ? pricedSubtotal.toFixed(2) : '';
      if (cautionHidden) cautionHidden.value = valid && caution !== null
        ? caution.toFixed(2) : '';
      if (replacementHidden) replacementHidden.value =
        valid && caution > 0 ? replacement.toFixed(2) : '';
      return valid;
    }

    function applyOfferFromLink() {
      const hash = window.location.hash.slice(1);
      const legacy = {
        rental: 'event_essentiel', autonomous: 'event_essentiel',
        location_avec: 'event_essentiel', location_sans: 'event_essentiel',
        abonnement: 'location_personnalisee', pro: 'location_personnalisee',
        location_particulier: 'location_personnalisee', location_pro: 'location_personnalisee',
        pro_education: 'location_personnalisee', pro_starter: 'location_personnalisee',
        pro_business: 'location_personnalisee', pro_entreprise: 'location_personnalisee',
        custom: 'achat', special: 'location_personnalisee'
      };
      const offerKey = legacy[hash] || (OFFER_CONFIG[hash] ? hash : '');
      if (offerKey && offerSelect) offerSelect.value = offerKey;
      if (rentalMode && ['rental', 'location_avec'].includes(hash)) rentalMode.value = 'avec';
      if (rentalMode && ['autonomous', 'location_sans', 'special'].includes(hash)) rentalMode.value = 'sans';
      refresh();
      const legacyQuantity = { pro_education: 92, pro_starter: 182, pro_business: 363,
        pro_entreprise: 605, abonnement: 182, pro: 363 }[hash];
      if (legacyQuantity && quantityInput) {
        quantityInput.value = String(legacyQuantity);
        refresh();
      }
    }

    offerSelect?.addEventListener('change', refresh);
    form.querySelector('[data-custom-quantity-cta]')?.addEventListener('click', () => {
      if (!offerSelect || !quantityInput) return;
      offerSelect.value = 'location_personnalisee';
      offerSelect.dispatchEvent(new Event('change', { bubbles: true }));
      quantityInput.focus();
      try { quantityInput.select(); } catch (_) { /* Some mobile browsers do not select numeric fields. */ }
    });
    quantityInput?.addEventListener('input', refresh);
    model?.addEventListener('change', refresh);
    windowQty?.addEventListener('input', refresh);
    [targetInput, startInput, endInput].forEach(input => input?.addEventListener('input', refresh));
    rentalMode?.addEventListener('change', refresh);
    agentZoneInput?.addEventListener('change', refresh);
    targetInput?.addEventListener('change', refresh);
    startInput?.addEventListener('change', refresh);
    endInput?.addEventListener('change', refresh);
    form.querySelectorAll('[data-agent-options] input').forEach(input => {
      input.addEventListener('change', refresh);
      input.addEventListener('input', refresh);
    });
    // A repeat click on an unchanged fragment does not fire hashchange.
    document.addEventListener('click', event => {
      const choice = event.target.closest?.('a[href^="#"]');
      if (!choice || !OFFER_CONFIG[choice.hash.slice(1)] || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (choice.hash === window.location.hash) applyOfferFromLink();
      form.scrollIntoView({ block: 'start' });
      offerSelect.focus({ preventScroll: true });
    });
    window.addEventListener('hashchange', applyOfferFromLink);
    document.addEventListener('language:changed', refresh);
    form.addEventListener('submit', event => {
      if (!refresh() || !form.checkValidity()) {
        event.preventDefault();
        form.reportValidity();
      }
    });
    applyOfferFromLink();
  }
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-order-form]').forEach(initOrderForm);
  });
})();
