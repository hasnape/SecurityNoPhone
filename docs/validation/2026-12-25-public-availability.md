# Disponibilité indicative du formulaire de devis

Lot client public distinct de l'administration et de la base privée.
Le formulaire consulte exclusivement un endpoint de lecture de disponibilité
avec dates, quantités par modèle et un déverrouilleur, sans coordonnées client.
Résultat : disponible, insuffisant ou confirmation manuelle. En cas d'erreur
réseau, la demande de devis reste disponible. Pas de réservation automatique,
pas de modification des offres, cautions, paiements ou de la soumission Formspree.
Le client utilise une clé conçue pour être publiable ; aucun secret serveur,
schéma privé, compte, données réelles ou interface d'administration dans ce lot.
La recette source ne remplace pas un test connecté du site publié ou du mobile.

## Recette du candidat et correctif de resélection
- Sur le navigateur cloud (ordinateur) : 49 avec fenêtre disponibles, 97 avec
  fenêtre insuffisantes ; location personnalisée 73 sur deux jours disponible.
  Quatre langues et RTL, quantité et date conservées. Pas d'envoi Formspree.
- Revue : la resélection d'un pack sur le fragment déjà actif ne déclenche pas
  hashchange. Le script revérifie maintenant après le clic.
- Test navigateur : URL #event_essentiel, sélection manuelle Mini puis clic
  catalogue Essentiel sur le même fragment : 49 disponibles → 97 insuffisantes.
  Preuve du recalcul asynchrone sur l'API réelle. Aucun enregistrement de test.
