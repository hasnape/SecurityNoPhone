import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ('produit-reel-logo.jpg', 'produit-reel-fenetre.jpg', 'produit-reel-kit.jpg')

class RealProductMediaTests(unittest.TestCase):
    def test_gallery_and_alt_keys(self):
        translations = (ROOT / 'js/translations.js').read_text(encoding='utf-8')
        for name in ('index.html', 'solutions.html'):
            html = (ROOT / name).read_text(encoding='utf-8')
            self.assertEqual(html.count('id="photos-reelles"'), 1)
            gallery = html.split('id="photos-reelles"', 1)[1].split('</section>', 1)[0]
            for asset in ASSETS:
                self.assertIn(f'src="media/{asset}"', gallery)
                self.assertTrue((ROOT / 'media' / asset).read_bytes().startswith(b'\xff\xd8'))
            for key in re.findall(r'data-i18n(?:-alt)?="([^"]+)"', gallery):
                self.assertEqual(translations.count(f'"{key}":'), 4, key)
            self.assertEqual(gallery.count('loading="lazy"'), 3)

    def test_hero_video_and_nexus_preserved(self):
        html = (ROOT / 'index.html').read_text(encoding='utf-8')
        hero = html.split('class="snf-home-hero"', 1)[1].split('</section>', 1)[0]
        self.assertIn('controls playsinline preload="none"', hero)
        self.assertNotIn('autoplay', hero)
        self.assertIn('media/presentation-produit-2026.mp4', hero)
        self.assertIn('media/presentation-produit-2026-poster.jpg', hero)
        self.assertIn('media/pochette-securitynophone.mp4', html)
        self.assertIn('support.html#aide-prestation', html)
        self.assertIn('49 pochettes · 69 € TTC la journée', hero)
        self.assertIn(b'ftyp', (ROOT / 'media/presentation-produit-2026.mp4').read_bytes()[:32])

if __name__ == '__main__':
    unittest.main()
