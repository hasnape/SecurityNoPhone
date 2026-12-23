from pathlib import Path
from html.parser import HTMLParser
import json
import unittest
from urllib.parse import urlsplit, parse_qs

ROOT = Path(__file__).resolve().parents[1]
class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []
    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.links.append(dict(attrs))

def links(path):
    parser = Links()
    parser.feed((ROOT / path).read_text(encoding="utf-8"))
    return parser.links

class NexusSupportPortal(unittest.TestCase):
    def test_exact_tenant_and_existing_contacts(self):
        support = links("support.html")
        added = [a for a in support if a.get("data-i18n") == "nexus_support_cta"]
        self.assertEqual(len(added), 1)
        u = urlsplit(added[0]["href"])
        self.assertEqual((u.scheme, u.hostname, u.path), ("https", "www.nexussupporthub.fr", "/client"))
        self.assertEqual(parse_qs(u.query), {"company": ["SecurityNoPhone"], "brand": ["SecurityNoPhone"]})
        self.assertTrue(any(a.get("href") == "mailto:snophone.info@gmail.com" for a in support))
        self.assertTrue(any(a.get("href") == "tel:+33745201310" for a in support))
        for page in ("index.html", "contact.html"):
            found = [a for a in links(page) if a.get("data-i18n") == "nexus_support_cta"]
            self.assertEqual([a["href"] for a in found], ["support.html#aide-prestation"])
    def test_i18n_all_languages(self):
        raw = (ROOT / "js/translations.js").read_text(encoding="utf-8")
        data = json.loads(raw.split("=", 1)[1].strip().rstrip(";"))
        for lang in ("fr", "en", "de", "ar"):
            for key in ("nexus_support_cta", "nexus_support_desc"):
                self.assertTrue(data[lang][key].strip())
