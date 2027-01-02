# Calcul automatique Mondial Relay multi-colis — 2 janvier 2027

Le propriétaire a demandé de débloquer le paiement au-delà de 95 pochettes, avec calcul logistique. Le 2 janvier il avait confirmé un carton de 95 pochettes pesant 4,3 kg emballage et déverrouilleur compris, 50 × 30 cm et hauteur inférieure à 38 cm. Le nombre de cartons standard est `ceil(quantité/95)`. Le premier aller-retour demeure inclus dans le tarif de location. Forfait TTC de chaque carton standard supplémentaire : 31,98 € (2 × 15,99 € au tarif publié pour 5 kg, hors éventuelles options). Un seul déverrouilleur est prévu pour la réservation standard, sauf devis particulier. Ce forfait n'est pas assimilé à des frais effectivement engagés pour une annulation, qui restent soumis aux frais réels justifiés et aux droits applicables.

Sources vérifiées le 2 janvier : [Tarifs publics Mondial Relay](https://www.mondialrelay.fr/envoi-de-colis/tarifs-expeditions/) ; [dimensions du réseau](https://www.mondialrelay.fr/faq/envoyer-un-colis/quelle-est-la-taille-maximale-des-colis/) ; [délai moyen de 3 à 5 jours ouvrés en métropole](https://www.mondialrelay.fr/faq/envoyer-un-colis/quel-est-le-delai-moyen-de-livraison/). Prévoir le délai réel et les capacités du Point Relais avant expédition. Pas de souscription, label ou achat automatique. La grille de location et les cautions sont inchangées. Hors métropole (hors Corse), agent, personnalisation, livraison exceptionnelle ou conditions non chiffrées : devis exact selon le parcours existant. Limite de 95 par carton, non commerciale ; limite technique de traitement de 100 000 existante, au-delà devis manuel. Pour les très grands volumes le commerçant reste tenu de garantir sa capacité d'exécution ou de rembourser intégralement.

| Pochettes | Cartons | Prix de location journée | Transport supplémentaire | Montant TTC hors caution |
|---:|---:|---:|---:|---:|
| 49 | 1 | 69,00 € | 0 € | 69,00 € |
| 97 | 2 | 109,00 € | 31,98 € | 140,98 € |
| 182 | 2 | 189,00 € | 31,98 € | 220,98 € |
| 303 | 4 | 299,00 € | 95,94 € | 394,94 € |
| 484 | 6 | 449,00 € | 159,90 € | 608,90 € |
| 1 000 | 11 | 928,88 € | 319,80 € | 1 248,68 € |

## Vérifications préalables

- Migration additive, aucune modification des dossiers existants. Configuration NULL conserve le comportement précédent ; le serveur et PostgreSQL recalculent séparément le supplément. Test rollback : transport falsifié refusé, J+29 hors stock bloqué, J+30 avec supplément et caution séparée accepté, sans réservation réelle.
- 18/18 de la validation de release ; tests ciblés du service 15/15, DOM réel local FR/EN/DE/AR : affichage du nouveau supplément, consentement réinitialisé, rejet stock et devis exact préservés. Grille commerciale PDF 2 pages rendue et contrôlée.
- Sandbox API à 97 et 1 000 pochettes : 140,98 € et 1 248,68 € ; 182 à J+29 refusé. Nouveau paiement fictif 220,98 € (182 pochettes, caution distincte 47,25 €) confirmé `paid_procurement`, puis remboursé en intégralité ; fonction de recette fermée et nouvelles demandes Sandbox désactivées. Aucun paiement réel. Sept captures Sandbox remboursées depuis la recette initiale. La production existante à 49 pochettes reste à 69 €.
- Déploiement progressif : migration et serveur compatibles avec la configuration précédente, publication du calculateur et CGV/PDF, vérification publique, puis activation de la capacité multi-colis dans la configuration Live. Ne pas modifier une réservation existante ou ses conditions acceptées. Pour revenir au comportement initial, désactiver le supplément automatique en rétablissant la limite technique standard de 95 avec les deux valeurs de configuration de colis à NULL ; conserver tout traitement des paiements existants.
