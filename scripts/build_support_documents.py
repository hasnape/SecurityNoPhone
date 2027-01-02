#!/usr/bin/env python3
"""Build the printable support kit recovered from support.html before bb28226.

Requires ReportLab and DejaVu Sans. Runtime downloads are ordinary static PDF links.
The templates reflect PRODUCT_FACTS.md; fields are blank for handwritten completion.
"""
from pathlib import Path
import sys
from reportlab import rl_config
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer, Table,
                               TableStyle, PageBreak, KeepTogether)
from reportlab.lib.utils import ImageReader

rl_config.useA85 = 0  # Binary PDFs, without the ASCII85 wrapper.
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'documents/support'
OUT.mkdir(parents=True, exist_ok=True)
FONT = Path('/usr/share/fonts/truetype/dejavu')
pdfmetrics.registerFont(TTFont('SNF', str(FONT / 'DejaVuSans.ttf')))
pdfmetrics.registerFont(TTFont('SNF-Bold', str(FONT / 'DejaVuSans-Bold.ttf')))
pdfmetrics.registerFontFamily('SNF', normal='SNF', bold='SNF-Bold')
INK = colors.HexColor('#1d2330')
GOLD = colors.HexColor('#c5a14e')
LINE = colors.HexColor('#cbd0d8')
SOFT = colors.HexColor('#f1f4fa')
W, H = A4
CW = W - 36 * mm - 12
NOTICE = ("Pour une location, la disponibilité dépend du stock de chaque modèle et des délais logistiques. "
          "En cas de réapprovisionnement, prévoyez au moins <b>30 jours calendaires</b> avant le début. "
          "Pour un acheminement standard de petites quantités, comptez 5 jours selon disponibilité. Pour les achats : 5 jours jusqu’à 100, 30 jours au-delà, sous réserve de confirmation.")
BODY = ParagraphStyle('body', fontName='SNF', fontSize=9.3, leading=14,
                      textColor=INK, spaceAfter=7)
SMALL = ParagraphStyle('small', parent=BODY, fontSize=8.6, leading=11.6)
TITLE = ParagraphStyle('title', parent=BODY, fontName='SNF-Bold', fontSize=21,
                       leading=27, spaceAfter=12)
SUB = ParagraphStyle('sub', parent=BODY, fontName='SNF-Bold', fontSize=11,
                     leading=15, spaceBefore=10, spaceAfter=7)
POSTER = ParagraphStyle('poster', parent=TITLE, fontSize=28, leading=36,
                        alignment=TA_CENTER, spaceAfter=20)
CENTER = ParagraphStyle('center', parent=BODY, alignment=TA_CENTER, fontSize=12,
                        leading=19, spaceAfter=17)


def p(text, style=BODY):
    return Paragraph(text, style)


def section(title, *lines):
    return [p(title, SUB)] + [p(line) for line in lines]


def fields(labels):
    rows = [[p(label, SMALL), p('........................................................................', SMALL)]
            for label in labels]
    t = Table(rows, colWidths=[49 * mm, CW - 49 * mm])
    t.setStyle(TableStyle([('VALIGN', (0, 0), (-1, -1), 'TOP'),
                          ('BOTTOMPADDING', (0, 0), (-1, -1), 5)]))
    return t


def table(headers, rows, widths):
    data = [[p('<b>' + h + '</b>', SMALL) for h in headers]]
    data += [[p(value, SMALL) for value in row] for row in rows]
    t = Table(data, colWidths=[CW * v for v in widths], repeatRows=1)
    t.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#e8edf5')),
                          ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#f7f8fb')]),
                          ('GRID', (0, 0), (-1, -1), .5, LINE),
                          ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                          ('TOPPADDING', (0, 0), (-1, -1), 5),
                          ('BOTTOMPADDING', (0, 0), (-1, -1), 5)]))
    return t


def frame(canvas, doc):
    canvas.setTitle(doc.title)
    canvas.setAuthor('SecurityNoPhone - Rép&Web')
    canvas.setSubject('Support et formation - documents opérationnels')
    logo = ImageReader(str(ROOT / 'images/IMG_20250421_182622-removebg-preview.png'))
    iw, ih = logo.getSize()
    scale = min(33 * mm / iw, 14 * mm / ih)
    canvas.drawImage(logo, 18 * mm, H - 23 * mm, iw * scale, ih * scale, mask='auto')
    canvas.setFont('SNF-Bold', 10)
    canvas.setFillColor(INK)
    canvas.drawRightString(W - 18 * mm, H - 16 * mm, 'SUPPORT & FORMATION')
    canvas.setStrokeColor(GOLD)
    canvas.line(18 * mm, H - 28 * mm, W - 18 * mm, H - 28 * mm)
    canvas.setFont('SNF', 7)
    canvas.setFillColor(INK)
    canvas.drawString(18 * mm, 13 * mm, 'securitynophone.com | snophone.info@gmail.com | +33 7 45 20 13 10')
    canvas.drawRightString(W - 18 * mm, 8 * mm, ('02/01/2027' if doc.title in ('Grille des offres SecurityNoPhone 2026', 'Guide de formation des équipes', 'Étiquette de contact') else ('01/01/2027' if doc.title in ('Fiche de retour matériel', 'Bon de livraison et retour') else '18/11/2026')) + ' | ' + str(doc.page))


def build(filename, title, story):
    if len(sys.argv) > 1 and filename not in sys.argv[1:]:
        return
    doc = SimpleDocTemplate(str(OUT / filename), pagesize=A4, rightMargin=18 * mm,
                            leftMargin=18 * mm, topMargin=35 * mm,
                            bottomMargin=23 * mm, title=title, invariant=1)
    doc.build(story, onFirstPage=frame, onLaterPages=frame)


materials = ['Pochettes avec fenêtre', 'Pochettes sans fenêtre',
             'Aimants professionnels', 'Sacs / signalétique si prévus au devis']
build('fiche-retour-materiel.pdf', 'Fiche de retour matériel', [
    p('Fiche de retour matériel', TITLE),
    fields(['Client / événement', 'Référence de prestation', 'Date et lieu']),
    *section('Inventaire à la restitution'),
    table(['Matériel', 'Livré', 'Retourné', 'Observations'],
          [[item, '........', '........', '........................'] for item in materials],
          [.40, .14, .16, .30]),
    *section('État du matériel',
             '[  ] Bon état général   [  ] Matériel manquant   [  ] Matériel endommagé',
             'Détails : .........................................................................................................',
             '........................................................................................................................'),
    *section('Caution remboursable - selon le type de location'),
    p('<b>Location à la journée jusqu’à 484 pochettes, même sur mesure</b> · 25 % du prix de location hors agents et suppléments. Mini 17,25 €, Essentiel 27,25 €, Confort 47,25 €, Grand 74,75 €, Prestige 112,25 €.', SMALL),
    p('<b>Autres locations</b> · barème par tranches ci-dessous. Aucune caution sur les achats.', SMALL),
    table(['Rang des pochettes', 'Caution par pochette dans cette tranche'],
          [['1re à 49e', '1,50 €'], ['50e à 99e', '1,40 €'],
           ['100e à 299e', '1,25 €'], ['À partir de la 300e', '1,10 €']],
          [.52, .48]),
    p('Chaque taux s’applique uniquement à sa tranche. Pour 182 pochettes en location de plusieurs jours, la caution est de <b>247,25 €</b>. Restitution après inventaire, déduction faite des retenues justifiées. En cas de perte ou dommage imputable au client, le prix de vente unitaire du lot s’applique (5,90 €, 5,50 € ou 4,90 €). Usure normale exclue. Toute retenue est déduite du remplacement, sans double facturation.', SMALL),
    Spacer(1, 8 * mm), fields(['Signature client / date', 'Responsable du contrôle'])])

build('bon-livraison-retour.pdf', 'Bon de livraison et retour', [
    p('Bon de livraison et retour', TITLE),
    fields(['Client / référence', 'Lieu de prestation', 'Date de livraison', 'Retour prévu']),
    table(['Matériel / colis', 'Quantité', 'État / observations'],
          [[item, '........', '.......................................'] for item in materials],
          [.43, .14, .43]),
    *section('Retour du matériel',
             '1. Compter les pochettes et les aimants ; joindre la fiche de retour.',
             '2. Emballer le matériel et protéger les mécanismes de fermeture.',
             '3. Déposer le colis sous 48 h après la fin de la location. Utiliser l étiquette de retour prépayée Mondial Relay si le colis est compatible.',
             '4. Déposer en Locker ou Point Relais adapté ; conserver la preuve de dépôt et signaler les écarts au service.'),
    fields(['Suivi Mondial Relay aller / retour', 'Point Relais / Locker de retour']),
    p('<b>Important :</b> ce bon est une fiche d’inventaire, pas une étiquette '
      'd’affranchissement. Utiliser l’étiquette du transporteur prévue pour votre prestation.', SMALL)])

build('protocole-confidentialite.pdf', 'Protocole de confidentialité', [
    p('Protocole de confidentialité', TITLE),
    p('Modèle d’organisation à compléter avec le responsable du lieu ou de l’événement. La pochette ne garantit pas une confidentialité absolue.'),
    fields(['Événement / lieu', 'Zones et période concernées', 'Responsable / point d’ouverture']),
    *section('Consignes à communiquer',
             '1. Indiquer clairement les zones où les photos et vidéos sont interdites.',
             '2. Expliquer l’utilisation des pochettes avant l’accueil des participants.',
             '3. Le participant conserve son téléphone dans la pochette verrouillée.',
             '4. Définir les exceptions et un point d’ouverture accessible aux personnes concernées.'),
    *section('Choix du modèle',
             '<b>Avec fenêtre :</b> écran tactile utilisable, appels et messages possibles ; '
             'la fenêtre floute l’image de la caméra avant.',
             '<b>Sans fenêtre :</b> pas d’accès à l’écran à travers la pochette fermée.'),
    *section('Répartition des rôles',
             'L’organisateur fixe les consignes du lieu et informe les participants et prestataires.',
             'Le responsable désigné conserve l’aimant professionnel et organise les ouvertures.',
             'La pochette fonctionne sans application ni accès au contenu du téléphone.'),
    fields(['Exceptions convenues', 'Validation organisateur / date'])])

build('notice-utilisation-rapide.pdf', 'Notice d’utilisation rapide', [
    p('Notice d’utilisation rapide', TITLE),
    p('Objectif : empêcher les photos et vidéos non autorisées tout en laissant le participant '
      'conserver son téléphone.'),
    *section('Avant l’arrivée des participants',
             '1. Choisir le modèle selon les consignes du lieu : avec ou sans accès à l’écran.',
             '2. Tester le placement du téléphone, le verrouillage et l’ouverture sur un appareil de référence.',
             '3. Désigner le responsable d’ouverture et lui confier l’aimant professionnel fourni.'),
    *section('À l’accueil',
             '1. Expliquer les consignes et le point d’ouverture au participant.',
             '2. Placer le téléphone dans la pochette choisie et fermer l’antivol.',
             '3. Vérifier la fermeture ; le participant conserve la pochette avec lui.',
             'Avec fenêtre : écran, appels et messages utilisables ; image de caméra avant floutée. '
             'Sans fenêtre : écran inaccessible tant que la pochette est fermée.'),
    *section('Ouverture et fin de prestation',
             '1. Faire ouvrir la pochette par le responsable équipé de l’aimant professionnel.',
             '2. Vérifier que le participant a récupéré son téléphone.',
             '3. Collecter et compter le matériel ; signaler tout manque ou dommage.'),
    *section('Entretien',
             'Toutes les pochettes sont en similicuir. Suivre les recommandations du fournisseur '
             'pour le nettoyage. Ne pas forcer le mécanisme de fermeture.')])

build('etiquette-contact.pdf', 'Étiquette de contact', [
    p('Votre point de contact', TITLE), Spacer(1, 10 * mm),
    p('SecurityNoPhone', POSTER),
    p('+33 7 45 20 13 10', POSTER),
    p('snophone.info@gmail.com', CENTER),
    p('Rép&amp;Web<br/>10 Grande Rue de Saint-Clair<br/>69300 Caluire-et-Cuire', CENTER),
    *section('Pour une ouverture sur place',
             'Adressez-vous au responsable désigné par l’organisateur.'),
    fields(['Responsable sur place', 'Téléphone', 'Point d’ouverture', 'Horaires convenus']),
    Spacer(1, 7 * mm),
    p('Pour contacter le service, indiquez votre référence, le lieu et les dates de la prestation. '
      'Les horaires d’assistance sont ceux convenus au devis.'),
    *section('Délais pour une prochaine demande', NOTICE),
    p('Le délai précède l’événement, le début de la location ou la livraison souhaitée pour un achat. Le devis confirme les modèles et les dates.')])

build('signaletique-bilingue.pdf', 'Espace sans photos et sans vidéos - FR / EN', [
    Spacer(1, 8 * mm), p('ESPACE SANS PHOTOS<br/>ET SANS VIDÉOS', POSTER),
    p('Merci de conserver votre téléphone<br/>dans sa pochette verrouillée.', CENTER),
    p('Pour une ouverture, adressez-vous<br/>au responsable désigné.', CENTER),
    Spacer(1, 12 * mm), p('NO PHOTOS<br/>NO VIDEOS', POSTER),
    p('Please keep your phone<br/>inside its locked pouch.', CENTER),
    p('To open a pouch, contact<br/>the designated organiser.', CENTER),
    Spacer(1, 7 * mm), p('Point d’ouverture / Opening point :<br/>................................................', CENTER)])

build('guide-formation-equipes.pdf', 'Guide de formation des équipes', [
    p('Guide de formation des équipes', TITLE),
    p('Adaptez ce déroulement au lieu, aux modèles et au devis accepté. L’équipe accompagne le dispositif de pochettes et n’assure pas la sécurité des personnes.'),
    fields(['Prestation / dates', 'Responsable d’équipe', 'Point d’ouverture']),
    *section('1. Préparer le dispositif',
             NOTICE,
             'Compter le délai avant l’événement, le début de mise à disposition ou la livraison souhaitée d’un achat. Additionner les deux modèles pour le délai, puis contrôler le stock de chaque modèle, les antivols, les aimants et le transport avant de confirmer.',
             'Identifier les zones sans photos ni vidéos, les accès et le point de sortie.',
             'Préparer la signalétique et informer les participants avant leur arrivée.'),
    *section('2. Former les personnes à l’accueil',
             'Faire un essai complet sur un téléphone de référence : positionnement, fermeture et ouverture.',
             'Expliquer les deux modèles : la fenêtre permet l’usage de l’écran et floute l’image de la caméra avant ; '
             'le modèle sans fenêtre empêche l’accès à l’écran.',
             'Confier les aimants aux personnes désignées et convenir du circuit des demandes d’ouverture.'),
    *section('3. Accueillir les participants',
             'Présenter les règles du lieu et les exceptions prévues, sans garantir l’absence de toute captation.',
             'Placer le téléphone dans le modèle retenu, fermer l’antivol et vérifier la fermeture.',
             'Le participant conserve son téléphone dans sa pochette. Indiquer clairement où demander une ouverture.'),
    p('<b>Phrase d’accueil possible :</b> « Les photos et vidéos ne sont pas autorisées ici. '
      'Vous gardez votre téléphone dans cette pochette. Pour toute ouverture, adressez-vous '
      'au responsable indiqué. »'),
    PageBreak(), p('Pendant et après la prestation', TITLE),
    *section('4. Accompagner les demandes',
             'Orienter les demandes d’ouverture vers le responsable équipé de l’aimant professionnel.',
             'Appliquer les exceptions convenues, notamment les besoins d’accessibilité ou d’usage médical.',
             'Ne pas forcer la fermeture. Isoler le matériel défectueux et signaler l’incident sans exposer de données personnelles.'),
    *section('5. Clôturer et restituer',
             'Ouvrir les pochettes et vérifier que chaque participant reprend son téléphone.',
             'Collecter, compter et contrôler les pochettes et aimants.',
             'Noter les manques ou dommages sur la fiche de retour, puis faire valider le constat.',
             'Organiser l’emballage et expédier le retour sous 48 h après la fin de la location avec l’étiquette prépayée Mondial Relay si compatible. Conserver le justificatif de dépôt.'),
    *section('Contrôles de fin',
             '[  ] Téléphones récupérés par les participants',
             '[  ] Pochettes comptées et état relevé',
             '[  ] Aimants et accessoires contrôlés',
             '[  ] Fiche de retour complétée',
             '[  ] Retour et transporteur conformes au devis'),
    *section('Documents à préparer',
             'Fiche de retour matériel ; bon de livraison/retour ; protocole de confidentialité ; '
             'notice rapide ; étiquette de contact ; signalétique bilingue.'),
    p('<b>Assistance :</b> snophone.info@gmail.com - +33 7 45 20 13 10. '
      'Préciser la référence, les dates et le lieu. Horaires selon le devis.')])

# Grille commerciale : caution événementielle 25 % et cautions Pro progressives.
build('grille-offres-2026.pdf', 'Grille des offres SecurityNoPhone 2026', [
    p('Offres et tarifs', TITLE),
    p(NOTICE),
    p('Le délai précède l’événement, le début de location ou la livraison souhaitée pour un achat. Le devis ou le paiement en ligne lorsqu’il est proposé confirme les dates, modèles, transport et montant. Tarifs TTC indicatifs (*) hors colis supplémentaires : voir logistique page 2. Une demande seule ne vaut pas réservation.', SMALL),
    *section('1. Location à la journée - particuliers et professionnels'),
    table(['Pack', 'Pochettes', 'Location TTC*', 'Caution (25 %)'],
          [['Mini','49','69 €','17,25 €'], ['Essentiel','97','109 €','27,25 €'],
           ['Confort','182','189 €','47,25 €'], ['Grand événement','303','299 €','74,75 €'],
           ['Prestige','484','449 €','112,25 €']], [.28,.18,.23,.31]),
    *section('2. Tarifs dégressifs selon la durée',
             'Même grille pour tous, sans engagement minimum. 1er jour : tarif du pack. Jours 2 et 3 : 40 % du tarif initial chacun ; jours 4 à 7 : 20 % chacun ; dès le 8e jour : 5 % chacun. Exemple pour 182 pochettes : 1 j 189 €, 2 j 264,60 €, 3 j 340,20 €, 7 j 491,40 €, 30 j 708,75 € (hors caution et options).'),
    *section('3. Location sur mesure dès 10 pochettes, durée libre',
             '<b>Une journée.</b> Jusqu’à 484 pochettes, le tarif et la caution du plus petit pack couvrant le besoin s’appliquent, pour les particuliers comme pour les professionnels.',
             '<b>Au-delà de 484 pochettes.</b> Premier jour : 449 € + 0,93 € par pochette supplémentaire, sans plafond commercial. Exemple : 1 000 pochettes, 928,88 € pour un jour. Même dégressivité ensuite. Estimation immédiate ; le devis confirme stock et logistique.'),
    p('<b>Réservation et règlement.</b> Paiement possible sur stock suffisant ou pour un réapprovisionnement lorsque le début est dans au moins 30 jours calendaires, après vérification des délais et frais. Le devis accepté ou le montant exact validé et le règlement intégral (hors caution distincte) confirment la réservation. Si nous ne pouvons pas assurer la prestation à la date convenue, remboursement intégral des sommes versées sous 14 jours, sans préjudice des droits légaux. Annulation client selon le devis et droits applicables.', SMALL),
    *section('4. Vente définitive - dès 50 pochettes'),
    table(['Quantité achetée', 'Prix unitaire TTC'],
          [['50-99','5,90 €'], ['100-299','5,50 €'], ['300 et plus','4,90 €']],
          [.55,.45]),
    PageBreak(),
    p('Caution, logistique et conditions', TITLE),
    p('Pour une journée jusqu’à 484 pochettes, y compris sur mesure, la caution correspond à <b>25 %</b> du prix de location hors agent et suppléments. Aucune caution pour un achat.'),
    *section('5. Caution par tranches pour les autres locations'),
    table(['Rang des pochettes mises à disposition', 'Taux marginal'],
          [['1re à 49e','1,50 € / pochette'],
           ['50e à 99e','1,40 € / pochette'],
           ['100e à 299e','1,25 € / pochette'],
           ['À partir de la 300e','1,10 € / pochette']],
          [.55,.45]),
    p('Chaque taux s’applique seulement à sa tranche. Exemple pour 182 pochettes en location de plusieurs jours · 247,25 €. Pour une journée en pack Confort · 47,25 € (25 % de 189 €).', SMALL),
    *section('6. Restitution, perte et remplacement',
             'Caution distincte du prix de location, remboursable après inventaire, '
             'sous réserve de déductions justifiées. Usure normale non facturée. '
             'Pochette manquante ou endommagée imputable au client : prix '
             'unitaire de vente du lot (5,90 € sous 100, 5,50 € de 100 à 299, '
             '4,90 € dès 300), en déduisant toute somme déjà retenue sur caution. '
             'Aucune double facturation.'),
    *section('7. Agent optionnel',
             '100 € TTC par agent et par journée de 7 heures maximum. '
             'Hors de Lyon, déplacement et hébergement si nécessaire en supplément, sur devis.'),
    *section('8. Acheminement et retour',
             'Location France métropolitaine hors Corse : premier forfait standard de 31,98 € TTC aller-retour inclus (95 pochettes max). Carton standard : 31,98 € ; regroupé en Point Relais jusqu’à 182 pochettes estimées : 51,98 €. Le calculateur sélectionne le transport le moins cher avant paiement. Nombre de colis estimé ; prix accepté définitif. Autres envois sur devis. Retour sous 48 h ; aucun frais pour retard du transporteur. Achat : livraison selon le colis confirmé.'),
    *section('9. Modèles et disponibilité',
             'Avec fenêtre, l’écran reste accessible et l’image de la caméra avant est floutée. Sans fenêtre, l’écran reste inaccessible dans la pochette fermée. Pour un lot mixte, détaillez les deux quantités. Le délai dépend du total. La disponibilité se vérifie pour chaque modèle.',
             'Exemple : 90 avec fenêtre et 10 sans fenêtre = 100 pochettes. Vérifier le stock réel des deux modèles, les aimants et le transport. Si le stock manque, réapprovisionnement à J+30 minimum ; le volume demandé seul ne suffit pas à décider.'),
    p('<b><link href="https://securitynophone.com/commande.html" color="#765411">Demander un devis sur securitynophone.com/commande.html</link></b><br/>'
      'snophone.info@gmail.com ; +33 7 45 20 13 10. '
      'Montants indicatifs, disponibilités et conditions à confirmer avant accord.'),
])

for pdf in sorted(OUT.glob('*.pdf')):
    print(pdf.relative_to(ROOT))
