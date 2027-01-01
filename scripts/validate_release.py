#!/usr/bin/env python3
"""Dependency-free source gates; browser and external-service evidence stays separate."""
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import urlsplit, unquote
import collections
import ast
import hashlib
import json
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
PAGES = ['index.html', 'solutions.html', 'accompagnement.html', 'experience.html',
         'clients.html', 'secteurs.html', 'contact.html', 'blog.html', 'ressources.html',
         'support.html', 'commande.html', 'suivi.html', 'mentions-legales.html',
         'cgv.html', 'cgu.html', 'confidentialite.html', 'cookies.html',
         'retraction.html', 'mediation.html', 'gestion-reservations.html', 'paiement-retour.html']
errors, warnings, checks = [], [], []


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids, self.keys, self.urls, self.inline_scripts, self.forms = [], [], [], [], []
        self.h1, self.script = 0, None
        self.stack = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if 'id' in attrs:
            self.ids.append(attrs['id'])
        self.keys.extend(attrs[key] for key in ['data-i18n', 'data-i18n-placeholder', 'data-i18n-title', 'data-i18n-alt'] if key in attrs)
        for key in ['href', 'src', 'poster']:
            if key in attrs:
                self.urls.append(attrs[key])
        if tag == 'h1':
            self.h1 += 1
        if tag == 'form':
            self.forms.append(attrs)
        if tag == 'script' and 'src' not in attrs and attrs.get('type', '') not in ['application/ld+json', 'application/json']:
            self.script = ''
        if tag in ['a', 'button']:
            if self.stack:
                errors.append('Interactive nesting: ' + tag + ' inside ' + self.stack[-1])
            self.stack.append(tag)

    def handle_endtag(self, tag):
        if tag == 'script' and self.script is not None:
            self.inline_scripts.append(self.script)
            self.script = None
        if self.stack and self.stack[-1] == tag:
            self.stack.pop()

    def handle_data(self, data):
        if self.script is not None:
            self.script += data


def run(command):
    result = subprocess.run(command, cwd=ROOT, text=True, capture_output=True)
    if result.returncode:
        errors.append(' '.join(command) + '\n' + result.stdout + result.stderr)
    return result


translations = json.loads((ROOT / 'js/translations.js').read_text().removeprefix('window.translations = ').removesuffix(';\n'))
for path in list((ROOT / 'js').glob('*.js')) + [ROOT / 'redirect-lang.js']:
    run(['node', '--check', str(path)])
checks.append('JavaScript syntax: all external scripts')
for script in (ROOT / 'scripts').glob('*.py'):
    ast.parse(script.read_text(), filename=str(script))
checks.append('Python validation scripts parse')

for name in PAGES + ['includes/navbar.html', 'includes/footer.html']:
    parsed = Page()
    parsed.feed((ROOT / name).read_text())
    if not name.startswith('includes/') and parsed.h1 != 1:
        errors.append(f'{name}: expected one H1, found {parsed.h1}')
    for value, count in collections.Counter(parsed.ids).items():
        if count > 1:
            errors.append(f'{name}: duplicate id {value}')
    for key in parsed.keys:
        for lang in ['fr', 'en', 'de', 'ar']:
            if key not in translations[lang]:
                errors.append(f'{name}: missing {lang} translation {key}')
    for value in parsed.urls:
        url = urlsplit(value)
        if not url.scheme and not url.netloc and url.path and not (ROOT / unquote(url.path)).exists():
            errors.append(f'{name}: missing local target {value}')
    for script in parsed.inline_scripts:
        with tempfile.NamedTemporaryFile(mode='w', suffix='.js') as temp:
            temp.write(script)
            temp.flush()
            run(['node', '--check', temp.name])
checks.append(f'{len(PAGES)} current pages + shared header/footer: H1, ids, local files, i18n keys, inline JS')
# The operational PDF support documents are public deliverables: require real files,
# not dead links or a regenerated source without its PDF binaries.
for filename in ('fiche-retour-materiel.pdf', 'bon-livraison-retour.pdf',
                 'protocole-confidentialite.pdf', 'notice-utilisation-rapide.pdf',
                 'etiquette-contact.pdf', 'signaletique-bilingue.pdf',
                 'guide-formation-equipes.pdf', 'grille-offres-2026.pdf'):
    path = ROOT / 'documents' / 'support' / filename
    if not path.is_file():
        errors.append('Public PDF missing: ' + filename)
        continue
    data = path.read_bytes()
    if len(data) < 2000 or not data.startswith(b'%PDF-') or b'%%EOF' not in data[-128:]:
        errors.append('Invalid PDF header/EOF or unexpectedly small file: ' + filename)
checks.append('Eight current public support and commercial PDFs: magic, EOF and size')

ET.parse(ROOT / 'sitemap.xml')
checks.append('Sitemap XML parses')

order = (ROOT / 'commande.html').read_text()
parsed = Page()
parsed.feed(order)
form = next((f for f in parsed.forms if f.get('id') == 'orderForm'), {})
if form.get('action') != 'https://formspree.io/f/mbgyqblr' or form.get('method', '').upper() != 'POST':
    errors.append('Primary form transport contract changed')
# All SecurityNoPhone forms previously routed through legacy Formspree accounts.
for filename, form_id in [('suivi.html', 'trackingForm'), ('index_es.html', 'contactForm'),
                          ('index_fully_translated_ar_.html', 'contactForm'),
                          ('index_fully_translated_de.html', 'contactForm'),
                          ('includes/test.html', 'contactForm')]:
    parsed_form = Page()
    parsed_form.feed((ROOT / filename).read_text())
    target = next((f for f in parsed_form.forms if f.get('id') == form_id), {})
    if target.get('action') != 'https://formspree.io/f/mbgyqblr' or target.get('method', '').upper() != 'POST':
        errors.append(f'{filename}: dedicated Formspree transport contract changed')
checks.append('Dedicated Formspree endpoint for order, tracking and legacy contact forms')
for value in ['event_mini', 'event_essentiel', 'event_confort', 'event_grand',
              'event_prestige', 'location_personnalisee', 'achat', 'special_event']:
    if f'value="{value}"' not in order:
        errors.append('Offer missing: ' + value)

for name in ['offre', 'quantite', 'modele', 'avec_fenetre', 'sans_fenetre', 'preavis_jours', 'date_debut', 'date_fin', 'date_souhaitee', 'nom', 'email', 'adresse', '_gotcha', 'montant_total_estime', 'caution_total', 'tarif_remplacement_unitaire']:
    if f'name="{name}"' not in order:
        errors.append('Form field removed: ' + name)
logo = hashlib.sha256((ROOT / 'images/IMG_20250421_182622-removebg-preview.png').read_bytes()).hexdigest()
if logo != 'd685886681a35b5fdfa8b5d628eb290371614d5d417ba7349991afa7be6d9531':
    errors.append('Official logo bytes changed: review baseline explicitly')
checks.append('Form endpoint, fields, offers and logo contracts')
calculator = (ROOT / 'js/order-form.js').read_text()
rates = {
    'event_mini': r"event_mini:\s*\{\s*type:\s*'event',\s*quantity:\s*49,\s*price:\s*69\s*\}",
    'event_prestige': r"event_prestige:\s*\{\s*type:\s*'event',\s*quantity:\s*484,\s*price:\s*449\s*\}",
    'event_essentiel': r"event_essentiel:\s*\{\s*type:\s*'event',\s*quantity:\s*97,\s*price:\s*109\s*\}",
    'event_confort': r"event_confort:\s*\{\s*type:\s*'event',\s*quantity:\s*182,\s*price:\s*189\s*\}",
    'event_grand': r"event_grand:\s*\{\s*type:\s*'event',\s*quantity:\s*303,\s*price:\s*299\s*\}",
    'purchase_minimum': r"achat:\s*\{\s*type:\s*'purchase',\s*minQuantity:\s*50\s*\}",
    'short_notice': r'const SHORT_NOTICE_DAYS = 5;',
    'quantity_limit': r'const SHORT_NOTICE_LIMIT = 100;',
    'notice_days': r'const NOTICE_DAYS = 30;',
    'progressive_deposit_tiers': r'const DEPOSIT_TIERS = Object\.freeze',
    'progressive_deposit_calculation': r'function calculateDeposit\(quantity\)',
    'deposit_first_49': r'upTo: 49, cents: 150',
    'deposit_next_50': r'upTo: 99, cents: 140',
    'deposit_next_200': r'upTo: 299, cents: 125',
    'deposit_300_plus': r'upTo: Infinity, cents: 110',
    'purchase_tiers': r'function purchaseUnitPrice\(quantity\)',
    'dates_start': r'function earliestRequestDate\(quantity\)',
    'dates_duration': r'end < start',
    'target_date_required': r'targetInput\.required = dated',
    'rental_dates_required': r'endInput\.required = usesRentalDates',
    'degressive_rental': r'function rentalDurationPercent\(days\)',
    'extended_volume_rate': r'const EXTRA_POUCH_CENTS = 93;',
    'degressive_rental_estimate': r'baseCents \* percent',
    'custom_quantity_minimum': r"quantityInput\.min = customRental \? '10'",
    'custom_quantity_validation': r"quantity < 10",
    'custom_duration_no_minimum': r'custom_rental_dates_order',
    'quote_only_total': r'const pricedSubtotal = total !== null',
    'custom_event_floor': r'CUSTOM_EVENT_FLOOR = Object\.freeze',
    'custom_reference_calculation': r'function customRentalReference\(quantity, startISO, endISO\)',

    'custom_rental_dates_visible': r'showElement\(rentalGroup, usesRentalDates\)',
}
if 'monthlyPrice' in calculator or 'minMonths' in calculator:
    errors.append('Retired monthly pricing must not return')
for label, pattern in rates.items():
    if not re.search(pattern, calculator):
        errors.append('Pricing baseline changed: ' + label)
checks.append('Approved fixed offers, custom rental price reference and progressive refundable deposit')


def luminance(color):
    channels = [int(color[i:i + 2], 16) / 255 for i in [1, 3, 5]]
    channels = [v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in channels]
    return sum(v * w for v, w in zip(channels, [.2126, .7152, .0722]))


css = (ROOT / 'style.css').read_text()
variables = dict(re.findall(r'(--snf-[\w-]+):\s*(#[0-9a-fA-F]{6})', css))
pairs = [('primary', '--snf-text', '--snf-accent'),
         ('secondary', '--snf-accent-strong', '--snf-surface'),
         ('muted', '--snf-text-muted', '--snf-background'),
         ('focus-light', '--snf-focus-light', '--snf-hero')]
contrasts = {}
for label, foreground, background in pairs:
    values = sorted([luminance(variables[foreground]), luminance(variables[background])])
    ratio = (values[1] + .05) / (values[0] + .05)
    contrasts[label] = round(ratio, 2)
    if ratio < 4.5:
        errors.append(f'{label}: contrast {ratio:.2f} < 4.5')
if 'main { overflow-x: clip; }' in css:
    errors.append('Global overflow masking must not replace a layout repair')
checks.append('Reference contrast pairs and horizontal-animation repair')
test_result = run(['node', '--test', 'tests/order-tracking.test.cjs'])
checks.append('Tracking contact regression tests')
checkout_test_result = run(['node', '--test', 'tests/checkout-modules.test.cjs'])
custom_rental_test_result = run(['node', '--test', 'tests/custom-rental-ui.test.cjs'])
checks.append('Private/business custom rentals: DOM-like simulation, pricing and dates')
checks.append('Recovered commercial modules: packs, simulation, agent modes and tracking')
rental_test_result = run(['node', '--test', 'tests/rental-term.test.cjs'])
checks.append('Unified daily grid, duration discount and notice/deposit regression tests')
run(['node', '--test', 'tests/booking-availability.test.cjs'])
checks.append('Booking request model, mixed quantities, event and rental dates')
run(['node', '--test', 'tests/booking-admin-api.test.cjs'])
checks.append('Admin API permits only authenticated management methods; login errors preserved')
run(['node', '--test', 'tests/checkout-online.test.cjs'])
checks.append('Checkout UI: explicit consent, exact price, session return, fail-closed and four locales')
run(['node', '--test', 'checkout-server/checkout-policy.test.mjs', 'checkout-server/paypal-orders.test.mjs', 'checkout-server/checkout-service.test.mjs'])
checks.append('Checkout server: stock, J+30, amount protection, idempotency, capture/refund and webhook validation')
inventory_test_result = run([sys.executable, '-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py'])
checks.append('Python regressions: committed deployment inventory and SEO contracts')
warnings.append('Mobile, real form delivery, payment, logistics and legal validation require separate evidence.')
warnings.append('Legacy translated index/order pages are outside this source gate; see baseline.')

files = subprocess.check_output(['git', 'ls-files', '--cached', '--others', '--exclude-standard'], cwd=ROOT, text=True).splitlines()
digest = hashlib.sha256()
for name in sorted(files):
    path = ROOT / name
    if path.is_file():
        digest.update(name.encode() + b'\0' + path.read_bytes() + b'\0')
report = {'ok': not errors, 'head': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
          'content_sha256': digest.hexdigest(), 'checks': checks, 'contrasts': contrasts,
          'errors': errors, 'limits': warnings, 'regression_output': test_result.stdout + rental_test_result.stdout + rental_test_result.stderr,
          'deployment_inventory_test_output': inventory_test_result.stdout + inventory_test_result.stderr}
folder = ROOT / '.release-validation'
folder.mkdir(exist_ok=True)
(folder / 'result.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({key: report[key] for key in ['ok', 'head', 'content_sha256', 'checks', 'contrasts', 'errors', 'limits']}, ensure_ascii=False, indent=2))
sys.exit(0 if report['ok'] else 1)
