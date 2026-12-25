# Interface de connexion et de gestion

L'interface web peut être servie statiquement. La base, le code SQL et les données de
réservation restent hors du dépôt public ; aucune clé secrète n'est utilisée.
Le compte authentifié doit être autorisé par le contrôle administrateur côté base.
L’interface porte noindex et reste hors du sitemap. Le menu Ressources & contact
contient désormais un lien Espace gestion (administration) en quatre langues,
marqué nofollow. Le lien ouvre seulement le formulaire de connexion ; les droits
d’accès et la protection des données côté base restent inchangés.
La clé client publiable est partagée avec l'interface de devis ; aucun secret,
e-mail de compte, identifiant réel d'utilisateur ou donnée client dans ce lot.
Le jeton de session reste en mémoire et est effacé à la déconnexion.
Le formulaire de connexion explique le refus d'identifiants sans révéler l'existence
d'un compte. L'interface de devis n'est pas modifiée hormis son lien versionné vers
le client de lecture partagé.
